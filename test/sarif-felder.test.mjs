// SARIF: gültige Adressen, Fingerabdrücke ohne Zeilennummer, Stufe je Regel, eine Version für alles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { toSarif } from '../lib/bericht/sarif.mjs';
import { alsUri } from '../lib/bericht/sarif-felder.mjs';
import { befund } from '../lib/befund.mjs';
import { client } from '../lib/github.mjs';
import { pruefeLokal } from '../lib/pruefung.mjs';
import { REGEL_STUFEN, REGEL_SPANNE } from '../lib/konfig/regelliste.mjs';
import { pseudoBlob, fuellung } from './hilfen.mjs';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const fund = (opts = {}) => befund({ regel: 'appended/padding', stufe: 'block', datei: 'a.js', zeile: 3, text: 'x = 1', warum: 'weil', ...opts });
const lauf = (befunde, unterdrueckt = []) => toSarif({ befunde, unterdrueckt }).runs[0];
const abdruck = (r) => r.partialFingerprints.primaryLocationLineHash;

/** Die Pflichtfelder aus SARIF 2.1.0, soweit Schleuse sie benutzt. Liefert Abweichungen als Text. */
function maengel(s) {
  const f = [];
  const soll = (ok, was) => { if (!ok) f.push(was); };
  const text = (t) => typeof t === 'string' && t.length > 0;
  soll(s.version === '2.1.0', 'version');
  soll(Array.isArray(s.runs), 'runs');
  for (const r of s.runs ?? []) {
    const regeln = r.tool?.driver?.rules ?? [];
    soll(text(r.tool?.driver?.name), 'driver.name');
    soll(new Set(regeln.map((x) => x.id)).size === regeln.length, 'rules: id doppelt');
    for (const x of regeln) {
      soll(text(x.id) && text(x.shortDescription?.text), `rule ${x.id}`);
      soll(['error', 'warning', 'note', 'none'].includes(x.defaultConfiguration?.level), `rule ${x.id}: level`);
      soll(/^\d+\.\d$/.test(x.properties?.['security-severity']) && x.properties.tags.includes('security'), `rule ${x.id}: properties`);
    }
    for (const [i, e] of (r.results ?? []).entries()) {
      soll(text(e.message?.text), `result ${i}: message`);
      soll(['error', 'warning', 'note', 'none'].includes(e.level), `result ${i}: level`);
      soll(Number.isInteger(e.ruleIndex) && regeln[e.ruleIndex]?.id === e.ruleId, `result ${i}: ruleIndex`);
      soll(Object.values(e.partialFingerprints ?? {}).every(text), `result ${i}: partialFingerprints`);
      for (const l of e.locations ?? []) {
        const p = l.physicalLocation;
        soll(/^(?:[A-Za-z0-9\-._~!$&'()*+,;=@/]|%[0-9A-F]{2})+$/.test(p?.artifactLocation?.uri ?? ''), `result ${i}: uri`);
        soll(p?.region === undefined || (Number.isInteger(p.region.startLine) && p.region.startLine >= 1), `result ${i}: startLine`);
      }
      for (const u of e.suppressions ?? []) soll(['inSource', 'external'].includes(u.kind), `result ${i}: suppression`);
    }
  }
  return f;
}

test('Adressen: kodiert, zurückrechenbar, Schrägstriche bleiben; die Meldung behält den lesbaren Text', () => {
  for (const name of ['app/[slug]/page.tsx', 'mit leer zeichen/a#b.js', '100%/50%25.js', 'süß/ümläut.js', 'c:/x?y=1.js', '日本/a.js']) {
    const uri = lauf([fund({ datei: name })]).results[0].locations[0].physicalLocation.artifactLocation.uri;
    assert.equal(decodeURIComponent(uri), name);
    assert.doesNotMatch(uri, /[ #?:[\]]|%(?![0-9A-F]{2})/);
    assert.equal(uri.split('/').length, name.split('/').length);
  }
  assert.equal(alsUri('src/a.config.mjs'), 'src/a.config.mjs', 'gewöhnliche Namen ändern sich nicht');
});

test('Adressen: Ein mitten im Emoji gekürzter Name bringt den Bericht nicht zum Absturz', () => {
  const b = fund({ datei: 'x'.repeat(299) + '😀.js' });
  assert.equal(b.datei.isWellFormed(), false, 'sonst beweist der Test nichts');
  assert.deepEqual(maengel(toSarif({ befunde: [b] })), []);
});

test('Fingerabdruck: gleich bei verschobener Zeile, anders bei anderem Inhalt, anderer Datei, anderer Regel', () => {
  const eins = (opts) => abdruck(lauf([fund(opts)]).results[0]);
  assert.match(eins(), /^[0-9a-f]{64}:1$/);
  assert.equal(eins({ zeile: 99 }), eins());
  assert.equal(eins({ text: '  x   =  1 ' }), eins(), 'Leerraum zählt nicht');
  const andere = [eins(), eins({ text: 'x = 2' }), eins({ datei: 'b.js' }), eins({ regel: 'appended/huge-line' })];
  assert.equal(new Set(andere).size, 4);
  const r = lauf([fund()]).results[0];
  assert.equal(r.partialFingerprints['schleuse/v1'], abdruck(r));
});

test('Fingerabdruck: gleiche Funde bekommen eine laufende Nummer, auch Unterdrücktes ohne Auszug', () => {
  const u = { regel: 'appended/padding', stufe: 'block', datei: 'a.js', zeile: 1, grund: 'ein Grund' };
  const r = lauf([fund(), fund({ zeile: 8 }), fund({ text: 'anders' })], [u, { ...u, zeile: 2 }]).results.map(abdruck);
  assert.deepEqual(r.map((x) => x.split(':')[1]), ['1', '2', '1', '1', '2']);
  assert.equal(new Set(r).size, 5);
  assert.equal(r[0].split(':')[0], r[1].split(':')[0]);
});

test('Regeln: übliche Stufe aus der Regelliste, unbekannte Kennungen gelten als block', () => {
  const regeln = new Map(lauf([fund({ regel: 'config/changed' }), fund({ regel: 'marker/eth-c2' })]).tool.driver.rules.map((r) => [r.id, r]));
  const level = { block: 'error', warn: 'warning', info: 'note' }; const schwere = { block: '8.0', warn: '5.0', info: '2.0' };
  for (const [id, r] of regeln) assert.deepEqual([r.defaultConfiguration.level, r.properties['security-severity']], [level[REGEL_STUFEN.get(id) ?? 'block'], schwere[REGEL_SPANNE.get(id)?.max ?? 'block']], id);
  assert.equal(regeln.get('check/incomplete').properties['security-severity'], '8.0', 'kann block melden, auch wenn warn üblich ist');
  assert.deepEqual(['marker/*', 'config/changed', 'disguise/base64-block', 'supply-chain/lock-without-manifest'].map((id) => regeln.get(id).defaultConfiguration.level), ['error', 'error', 'warning', 'note']);
});

test('Ganzer Bericht erfüllt die Pflichtfelder, jeder ruleIndex passt, auch bei Unterdrücktem', async () => {
  const basisText = JSON.stringify({ version: 1, rules: { 'disguise/*': 'off' }, exceptions: [{ path: 'app/**', rule: 'appended/padding', reason: 'bekannter Testfall' }] });
  const boese = Buffer.from('export default {};' + fuellung(507) + pseudoBlob(3000) + 'fromCharCode(');
  const r = await pruefeLokal([
    { pfad: 'app/[slug]/postcss.config.mjs', bytes: boese }, { pfad: 'next config.mjs', bytes: boese },
    { pfad: 'b.js', bytes: Buffer.from('x = "' + 'QUJD'.repeat(600) + '"') }, { pfad: '.schleuse.json', bytes: Buffer.from('{}') },
  ], { basisText });
  assert.ok(r.befunde.length >= 2 && r.unterdrueckt.length >= 2, 'sonst beweist der Test nichts');
  const s = toSarif(r);
  assert.deepEqual(maengel(s), []);
  assert.equal(s.runs[0].results.length, r.befunde.length + r.unterdrueckt.length);
  assert.ok(s.runs[0].results.filter((x) => x.suppressions).every((x) => s.runs[0].tool.driver.rules[x.ruleIndex].id === x.ruleId));
  const kaputt = structuredClone(s); kaputt.runs[0].results[0].ruleIndex++; kaputt.runs[0].results[1].locations[0].physicalLocation.artifactLocation.uri = 'a b';
  assert.equal(maengel(kaputt).length, 2, 'Gegenprobe: die Prüfung merkt Fehler');
});

test('Eine Version: SARIF, User-Agent und --version lesen package.json', async () => {
  assert.equal(lauf([]).tool.driver.version, version);
  let agent;
  await client({ fetchImpl: async (_, init) => { agent = init.headers['User-Agent']; return new Response('{}'); } }).pr('a', 'b', 1);
  assert.equal(agent, `schleuse/${version}`);
  const cli = spawnSync(process.execPath, [fileURLToPath(new URL('../bin/schleuse.mjs', import.meta.url)), '--version'], { encoding: 'utf8' });
  assert.deepEqual([cli.status, cli.stdout, cli.stderr], [0, `${version}\n`, '']);
});
