import { test } from 'node:test';
import assert from 'node:assert/strict';
import { passt, pruefeMuster } from '../lib/konfig/muster.mjs';
import { ladeKonfig, pruefeKonfig, fehlerText } from '../lib/konfig/schema.mjs';
import { GESCHUETZT, REGEL_IDS } from '../lib/konfig/regelliste.mjs';

test('Muster: * bleibt im Segment, ** geht über Segmente, ? ist ein Zeichen', () => {
  assert.ok(passt('test/fixtures/**', 'test/fixtures/a/b.js'));
  assert.ok(!passt('test/fixtures/**', 'test/fixtures'), '** am Ende braucht mindestens ein Segment');
  assert.ok(!passt('test/fixtures/**', 'src/test/fixtures/a.js'), 'verankert am Projektstamm');
  assert.ok(passt('**/*.snap', 'a/b/c.snap'));
  assert.ok(passt('**/*.snap', 'c.snap'), '** in der Mitte darf leer sein');
  assert.ok(passt('a/**/b.js', 'a/b.js') && passt('a/**/b.js', 'a/x/y/b.js'));
  assert.ok(passt('*.config.js', 'x.config.js') && !passt('*.config.js', 'src/x.config.js'));
  assert.ok(passt('a?c.js', 'abc.js') && !passt('a?c.js', 'a/c.js') && !passt('a?c.js', 'ac.js'));
  assert.ok(passt('docs/*', 'docs/a.md') && !passt('docs/*', 'docs/x/a.md'));
  assert.ok(!passt('a.js', 'A.js'), 'Groß-/Kleinschreibung zählt');
});

test('Muster: Platzhalter-Orgien bleiben schnell und korrekt', () => {
  const t = Date.now();
  assert.equal(passt('*a*a*a*a*a*a*a*a*b.js', 'a'.repeat(60) + '.js'), false);
  assert.equal(passt('**/**/**/**/x.js', 'a/'.repeat(40) + 'y.js'), false);
  assert.ok(Date.now() - t < 500);
});

test('Muster: „alles“ und Kaputtes wird abgelehnt', () => {
  for (const m of ['**', '*', '**/*', '?', '**/**', '*/**']) assert.match(pruefeMuster(m), /matches everything/, m);
  assert.match(pruefeMuster('/abs'), /relative/);
  assert.match(pruefeMuster('a/../b'), /\.\./);
  assert.match(pruefeMuster('a//b'), /empty segment/);
  assert.match(pruefeMuster('a**b'), /whole segment/);
  assert.match(pruefeMuster('a/[ab].js'), /unsupported character/);
  assert.match(pruefeMuster('a\\b'), /unsupported character/);
  assert.match(pruefeMuster(''), /non-empty/);
  assert.match(pruefeMuster('a\u202eb'), /unsupported character/);
  assert.equal(pruefeMuster('**/*.js'), null);
  assert.equal(pruefeMuster('test/**'), null);
});

const gut = { version: 1, regeln: { 'appended/huge-line': 'warnung', 'autostart/*': 'hinweis' },
  ausnahmen: [{ pfad: 'test/fixtures/**', regel: 'appended/huge-line', grund: 'Synthetische Fixtures für Tests' }],
  schwellen: { riesenzeile: 3000, entropie: 4.8 }, failOn: 'warnung' };

test('Schema: gute Datei wird übernommen', () => {
  const r = pruefeKonfig(gut);
  assert.deepEqual(r.fehler, []);
  assert.equal(r.konfig.regeln['appended/huge-line'], 'warn');
  assert.equal(r.konfig.schwellen.hugeLine, 3000);
  assert.equal(r.konfig.failOn, 'warn');
  assert.equal(r.konfig.ausnahmen.length, 1);
  const leer = pruefeKonfig({ version: 1 });
  assert.deepEqual(leer.fehler, []);
});

test('Schema: kaputte Dateien nennen Feld, Wert und Vorschlag', () => {
  const fehler = (o) => pruefeKonfig(o).fehler.map(fehlerText);
  assert.match(fehler({})[0], /version: Required field/);
  assert.match(fehler({ version: 2 })[0], /schema version/);
  assert.match(fehler({ version: 1, regln: {} })[0], /regln: Unknown field.*"rules"/);
  assert.match(fehler({ version: 1, regeln: { 'anhang/fuelung': 'fehler' } })[0], /regeln\.anhang\/fuelung: Unknown rule id.*"appended\/padding"/);
  assert.match(fehler({ version: 1, regeln: { 'anhg/*': 'aus' } })[0], /Unknown rule family.*"appended\/\*"/);
  assert.match(fehler({ version: 1, regeln: { 'appended/huge-line': 'warnng' } })[0], /Level must.*"warn"/);
  assert.match(fehler({ version: 1, regeln: { 'appended/huge-line': 3 } })[0], /value 3/);
  assert.match(fehler({ version: 1, ausnahmen: [{ pfad: '**', grund: 'weil es geht schon so' }] })[0], /ausnahmen\[0\]\.pfad.*matches everything/);
  assert.match(fehler({ version: 1, ausnahmen: [{ pfad: 'a/**' }] })[0], /ausnahmen\[0\]\.reason: Required field/);
  assert.match(fehler({ version: 1, ausnahmen: [{ pfad: 'a/**', grund: 'kurz' }] })[0], /ausnahmen\[0\]\.grund: Required/);
  assert.match(fehler({ version: 1, ausnahmen: [{ pfad: 'a/**', grund: '         ' }] })[0], /grund/);
  assert.match(fehler({ version: 1, ausnahmen: [{ pfad: 'a/**', grund: 'lange Begründung', regl: 'x' }] })[0], /regl: Unknown field.*"rule"/);
  assert.match(fehler({ version: 1, ausnahmen: [{ pfad: 'a/**', grund: 'lange Begründung', regel: 'nix/da' }] })[0], /ausnahmen\[0\]\.regel: Unknown rule id/);
  assert.match(fehler({ version: 1, ausnahmen: {} })[0], /Must be a list/);
  assert.match(fehler({ version: 1, schwellen: { riesenzeil: 5 } })[0], /Unknown threshold.*"hugeLine"/);
  assert.match(fehler({ version: 1, schwellen: { riesenzeile: '5' } })[0], /whole number/);
  assert.match(fehler({ version: 1, schwellen: { riesenzeile: 5 } })[0], /between 200 and/);
  assert.match(fehler({ version: 1, failOn: 'nie' })[0], /failOn: Must be info \| warn \| block/);
  assert.equal(pruefeKonfig({ version: 1, regln: 1 }).konfig, null, 'bei Fehlern keine halbe Konfiguration');
  assert.equal(pruefeKonfig([]).fehler.length, 1);
});

test('Schema: Bidi-Zeichen in Feldnamen und Werten stehen in der Meldung als ?', () => {
  for (const z of ['\u061c', '\u200e', '\u200f', '\u202a', '\u202e', '\u2066', '\u2069']) {
    const { fehler } = pruefeKonfig({ version: 1, [`ru${z}les`]: {}, failOn: `bl${z}ock` });
    assert.deepEqual(fehler.map((f) => [f.feld, f.wert]), [['ru?les', '{}'], ['failOn', '"bl?ock"']], z.codePointAt(0).toString(16));
  }
});

test('Schema: ladeKonfig fängt kaputtes JSON und Übergröße', () => {
  assert.match(ladeKonfig('{ nope').fehler[0].meldung, /Not valid JSON/);
  assert.match(ladeKonfig('x'.repeat(70_000)).fehler[0].meldung, /larger than 64 KB/);
  assert.deepEqual(ladeKonfig('\ufeff{"version":1}').fehler, []);
  assert.equal(ladeKonfig('{"version":1,"__proto__":{"x":1}}').fehler.length, 1, '__proto__ ist ein unbekanntes Feld');
});

test('Schema: geschützte Regeln lassen sich nicht abschalten oder absenken', () => {
  assert.ok(GESCHUETZT.has('appended/padding') && GESCHUETZT.has('marker/polinrider-v1') && !GESCHUETZT.has('marker/blockchain-dead-drop') && !GESCHUETZT.has('appended/huge-line'));
  for (const id of GESCHUETZT) {
    for (const stufe of ['aus', 'hinweis', 'warnung']) assert.match(pruefeKonfig({ version: 1, regeln: { [id]: stufe } }).fehler[0]?.meldung || '', /cannot be turned off/, `${id}=${stufe}`);
    assert.deepEqual(pruefeKonfig({ version: 1, regeln: { [id]: 'fehler' } }).fehler, []);
  }
  const fam = pruefeKonfig({ version: 1, regeln: { 'marker/*': 'aus' } });
  assert.deepEqual(fam.fehler, [], 'Familie ist erlaubt, schützt aber ihre Mitglieder');
  assert.match(fam.hinweise[0], /protected rule/);
  assert.ok(REGEL_IDS.length > 30);
});

test('Beispiel-Datei in examples/ ist gültig', async () => {
  const { readFile } = await import('node:fs/promises');
  const r = ladeKonfig(await readFile(new URL('../examples/schleuse.json', import.meta.url), 'utf8'));
  assert.deepEqual(r.fehler, []);
  assert.equal(r.konfig.ausnahmen.length, 2);
});
