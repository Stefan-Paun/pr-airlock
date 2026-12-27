// Alle Ausgaben sind Englisch; die alten deutschen Namen aus .schleuse.json und der Kommandozeile laufen weiter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, readdir } from 'node:fs/promises';
import { parseArgs } from '../bin/schleuse.mjs';
import { ladeKonfig, pruefeKonfig, fehlerText } from '../lib/konfig/schema.mjs';
import { ALTE_REGELN, ALTE_SCHWELLEN } from '../lib/konfig/alte-namen.mjs';
import { REGEL_IDS, FAMILIEN } from '../lib/konfig/regelliste.mjs';
import { configZeige } from '../lib/konfig/befehl.mjs';
import { pruefeLokal } from '../lib/pruefung.mjs';
import { NUR_AENDERUNG } from '../lib/lokal.mjs';
import { REGELN, pruefeDateien } from '../lib/regeln/index.mjs';
import { MARKER, DATEINAMEN } from '../lib/regeln/marker.mjs';
import { SCHWELLEN } from '../lib/regeln/anhang.mjs';
import { ladeKorpus } from '../lib/selbsttest/korpus.mjs';
import { regelFilter } from '../lib/selbsttest/auswertung.mjs';
import { toMarkdown } from '../lib/bericht/markdown.mjs';
import { toConsole } from '../lib/bericht/konsole.mjs';
import { toSarif } from '../lib/bericht/sarif.mjs';
import { toJson } from '../lib/bericht/json.mjs';
import { pseudoBlob } from './hilfen.mjs';

const exec = promisify(execFile);
const BIN = new URL('../bin/schleuse.mjs', import.meta.url).pathname;

// Eine .schleuse.json, wie sie vor der Umstellung im README stand (examples/schleuse.json bis 27.12.2026), plus alle alten Stufen.
const ALT = {
  version: 1,
  regeln: { 'autostart/pipe-to-shell': 'hinweis', 'tarnung/base64-block': 'warnung', 'projekt/*': 'warnung', 'lieferkette/namensnaehe': 'aus', 'anhang/riesenzeile': 'fehler' },
  ausnahmen: [
    { pfad: 'test/fixtures/**', regel: 'anhang/riesenzeile', grund: 'Synthetische Testdaten mit absichtlich langen Zeilen' },
    { pfad: 'docs/**', regel: 'tarnung/*', grund: 'Beispiele in der Anleitung' },
    { pfad: 'vendor/**', grund: 'Fremder Code, separat geprüft' },
  ],
  schwellen: { fuellung: 150, fuehrend: 250, mindestCode: 210, riesenzeile: 3000, entropie: 4.5, tokenMin: 3, base64Min: 2500 },
  failOn: 'fehler',
};
const NEU = {
  version: 1,
  rules: { 'autostart/pipe-to-shell': 'info', 'disguise/base64-block': 'warn', 'project/*': 'warn', 'supply-chain/similar-name': 'off', 'appended/huge-line': 'block' },
  exceptions: ALT.ausnahmen.map((a) => ({ path: a.pfad, ...(a.regel ? { rule: ALTE_REGELN.get(a.regel) } : {}), reason: a.grund })),
  thresholds: { padding: 150, leading: 250, minCode: 210, hugeLine: 3000, entropy: 4.5, tokenMin: 3, base64Min: 2500 },
  failOn: 'block',
};
const riese = 'const x = "' + pseudoBlob(3500) + '"; eval(String.fromCharCode(1)); atob(1);';

test('Alte deutsche Konfiguration bedeutet genau dasselbe wie die neue englische', () => {
  const alt = pruefeKonfig(ALT); const neu = pruefeKonfig(NEU);
  assert.deepEqual(alt.fehler, []); assert.deepEqual(neu.fehler, []);
  assert.deepEqual(alt.konfig, neu.konfig);
  assert.equal(configZeige(JSON.stringify(ALT)).stdout, configZeige(JSON.stringify(NEU)).stdout);
  for (const [a, n] of [['hinweis', 'info'], ['warnung', 'warn'], ['fehler', 'block']]) assert.equal(pruefeKonfig({ version: 1, failOn: a }).konfig.failOn, n);
  const gemischt = pruefeKonfig({ version: 1, regeln: { 'appended/huge-line': 'warnung', 'tarnung/*': 'info' }, exceptions: [{ pfad: 'a/**', reason: 'gemischte Namen' }] });
  assert.deepEqual(gemischt.fehler, []);
  assert.deepEqual({ ...gemischt.konfig.regeln }, { 'appended/huge-line': 'warn', 'disguise/*': 'info' });
});

test('Alte Konfiguration wirkt in der Prüfung; sie ins Englische zu übersetzen ist keine Lockerung', async () => {
  const dateien = [{ pfad: 'test/fixtures/a.js', bytes: Buffer.from(riese) }, { pfad: 'src/a.js', bytes: Buffer.from(riese) }];
  const lauf = (k, mehr = []) => pruefeLokal([...dateien, ...mehr], { basisText: JSON.stringify(k) });
  const alt = await lauf(ALT);
  assert.deepEqual(alt.befunde.map((b) => [b.regel, b.stufe, b.datei]), [['appended/huge-line', 'block', 'src/a.js']]);
  assert.equal(alt.unterdrueckt.length, 1);
  const neu = await lauf(NEU);
  for (const k of ['befunde', 'unterdrueckt', 'konfig']) assert.deepEqual(alt[k], neu[k], k); // Hinweise nennen die Feldnamen der Datei
  const uebersetzt = await lauf(ALT, [{ pfad: '.schleuse.json', bytes: Buffer.from(JSON.stringify(NEU)) }]);
  assert.deepEqual(uebersetzt.befunde.find((b) => b.regel === 'config/changed').details, ['Nothing loosened (only stricter or unchanged).']);
});

test('Alte Namen zeigen auf vorhandene neue; keiner ist zugleich ein neuer Name', () => {
  const neue = [...REGEL_IDS, ...FAMILIEN.map((f) => `${f}/*`)];
  for (const [alt, neu] of ALTE_REGELN) { assert.ok(neue.includes(neu), neu); assert.ok(!neue.includes(alt), alt); }
  for (const neu of ALTE_SCHWELLEN.values()) assert.ok(neu in SCHWELLEN, neu);
});

test('Geschützte Regeln bleiben auch unter dem alten Namen geschützt', () => {
  for (const stufe of ['aus', 'hinweis', 'warnung', 'off', 'info', 'warn']) {
    for (const id of ['anhang/fuellung', 'tarnung/magic-bytes', 'projekt/workflow-pwn-request', 'pruefung/unvollstaendig']) {
      assert.match(pruefeKonfig({ version: 1, regeln: { [id]: stufe } }).fehler[0]?.meldung || '', /cannot be turned off/, `${id}=${stufe}`);
    }
  }
});

test('Alter und neuer Name für dasselbe nebeneinander: Fehler statt Raten', () => {
  const erster = (o) => fehlerText(pruefeKonfig({ version: 1, ...o }).fehler[0]);
  assert.match(erster({ regeln: {}, rules: {} }), /rules: Same entry as "regeln"/);
  assert.match(erster({ rules: { 'anhang/riesenzeile': 'aus', 'appended/huge-line': 'block' } }), /Same entry as "anhang\/riesenzeile"/);
  assert.match(erster({ schwellen: { riesenzeile: 3000, hugeLine: 4000 } }), /Same entry as "riesenzeile"/);
  assert.match(erster({ exceptions: [{ path: 'a/**', pfad: 'b/**', reason: 'zwei Pfade' }] }), /exceptions\[0\]\.pfad: Same entry as "path"/);
  for (const k of ['constructor', 'toString', '__proto__']) assert.equal(ladeKonfig(`{"version":1,"rules":{"${k}":"off"}}`).konfig, null, k);
});

test('Alte Befehle und Schalter laufen weiter', async () => {
  assert.deepEqual(parseArgs(['selbsttest', '--regel', 'anhang/*', '--datum', '2026-12-27', '--korpus', 'k']), parseArgs(['selftest', '--rule', 'anhang/*', '--date', '2026-12-27', '--corpus', 'k']));
  assert.equal(parseArgs(['config', 'pruefe']).ziel[0], 'check');
  assert.equal(parseArgs(['config', 'zeige']).ziel[0], 'show');
  assert.ok(regelFilter(['anhang/*'])('appended/padding') && regelFilter(['tarnung/unsichtbar'])('disguise/invisible'));
});

// ---- Kein deutsches Wort in dem, was Schleuse ausgibt. Wortliste statt Spracherkennung: Sie findet deutsche Sätze, nicht jedes einzelne Wort.
const DEUTSCH = /[äöüÄÖÜß„“]|\b(?:der|das|dem|den|und|oder|nicht|nichts|kein|keine|ein|eine|einer|einen|ist|sind|wird|wurde|werden|mit|von|vom|auf|aus|aber|nur|sich|muss|zum|zur|zu|bei|beim|fehlt|Datei|Dateien|Regel|Regeln|Stufe|Befund|Zeichen|Zeile|Inhalt|Grund|Ausnahme|Quelle|Hinweis|Standard|Skript|Paket|anhang|tarnung|projekt|lieferkette|pruefung|konfig|fehler|warnung|hinweis|selbsttest|korpus|pruefe|zeige)\b/;
const englisch = (text, wo) => assert.ok(!DEUTSCH.test(text), `${wo}: „${DEUTSCH.exec(text)?.[0]}“ in ${String(text).slice(0, 200)}`);

test('Englisch: jede Regel, jeder Befundtext des Korpus, alle Berichte und die Hilfe', async () => {
  for (const r of REGELN) englisch(`${r.id} ${r.text}`, r.id);
  for (const m of [...MARKER, ...DATEINAMEN]) englisch(`${m.id} ${m.warum} ${m.quelle}`, m.id);
  for (const n of NUR_AENDERUNG) englisch(`${n.id} ${n.grund}`, n.id);
  const gesehen = new Set();
  for (const fall of await ladeKorpus()) {
    const r = await pruefeDateien(fall.dateien, { ladeBytes: async (d, max) => d._bytes?.subarray(0, max) ?? null, kontext: { ...fall.kontext } });
    for (const b of r.befunde) { gesehen.add(b.regel); englisch(`${b.regel} ${b.warum} ${b.quelle} ${(b.details ?? []).join(' ')}`, fall.kennung); }
    for (const h of r.hinweise) englisch(h, fall.kennung);
    // Der PR-Kommentar als Ganzes, ohne Fremdtext (Dateinamen und Auszüge stammen aus dem PR).
    const fremdfrei = { ...r, befunde: r.befunde.map((b) => ({ ...b, datei: 'a.js', auszug: 'x' })), meta: { ziel: 'o/r#1', dateien: 1 } };
    for (const f of [toMarkdown, (x) => toConsole(x, { farben: false }), (x) => JSON.stringify(toJson(x)), (x) => JSON.stringify(toSarif(x))]) englisch(f(fremdfrei), fall.kennung);
  }
  assert.ok(gesehen.size > 40, `nur ${gesehen.size} Regeln gesehen`);
  const k = { ...NEU, rules: { ...NEU.rules, 'appended/huge-line': 'info' }, exceptions: [{ path: 'test/fixtures/**', reason: 'synthetic test data' }] };
  const mit = await pruefeLokal([{ pfad: 'test/fixtures/a.js', bytes: Buffer.from(riese) }, { pfad: 'src/a.js', bytes: Buffer.from(riese) }, { pfad: '.schleuse.json', bytes: Buffer.from('{"version":1,"rules":{"appended/*":"off"},"failOn":"block"}') }], { basisText: JSON.stringify(k) });
  assert.equal(mit.unterdrueckt.length, 1);
  mit.meta.nichtAnwendbar = NUR_AENDERUNG;
  for (const f of [toMarkdown, (x) => toConsole(x, { farben: false }), (x) => JSON.stringify(toJson(x)), (x) => JSON.stringify(toSarif(x))]) englisch(f(mit), 'Bericht mit Konfiguration');
  englisch(toMarkdown({ befunde: [], meta: { ziel: 'x', dateien: 1, modus: 'scan' } }), 'sauberer Bericht');
  englisch((await exec(process.execPath, [BIN, '--help'])).stdout, '--help');
  englisch(configZeige(JSON.stringify(k)).stdout, 'config show');
});

test('Englisch: Textstellen im Quellcode, auch Fehlertexte, die kein Test auslöst', async () => {
  // Nur Zeichenketten mit Leerzeichen, ohne Kommentare und ohne den Code in ${…}. Einzelne Wörter sind innere Schlüssel.
  const wurzel = new URL('../', import.meta.url);
  const dateien = ['bin/', 'lib/'].map(async (o) => (await readdir(new URL(o, wurzel), { recursive: true })).filter((f) => f.endsWith('.mjs')).map((f) => o + f));
  let stellen = 0;
  for (const datei of (await Promise.all(dateien)).flat()) {
    const code = (await readFile(new URL(datei, wurzel), 'utf8')).replace(/\/\*\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
    for (const zeile of code.split('\n')) {
      let z = zeile;
      for (let vor = ''; vor !== z;) { vor = z; z = z.replace(/\$\{[^{}]*\}/g, '…'); }
      for (const m of z.matchAll(/'((?:[^'\\]|\\.)*)'|`([^`]*)`/g)) { const t = m[1] ?? m[2]; if (t.includes(' ')) { stellen++; englisch(t.replaceAll('korpus/', ''), datei); } }
    }
  }
  assert.ok(stellen > 200, `nur ${stellen} Textstellen gefunden`);
});
