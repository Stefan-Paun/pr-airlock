import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORT, alleBefunde, apiErgebnis, kurz, pruefeEinordnung, pruefeManifest, schluessel, seite, tabelle, uebersicht, vergleiche } from '../scripts/feldtest.mjs';

const lies = async (d) => JSON.parse(await readFile(d, 'utf8'));
const sha = (z) => z.repeat(40);
const pr = (n, mehr = {}) => ({ repo: 'a/b', number: n, base: sha('1'), head: sha('2'), changedFiles: 1, fork: false, bot: false, ...mehr });

test('Manifest: nur echte SHAs, saubere Repo-Namen, keine Doppelten', () => {
  assert.ok(pruefeManifest({ prs: [pr(1), pr(2)] }));
  for (const schlecht of [pr(1, { base: 'main' }), pr(1, { head: '--upload-pack=x' }), pr(0), pr(1, { repo: '../b' }), pr(1, { repo: '-x/b' })]) {
    assert.throws(() => pruefeManifest({ prs: [schlecht] }));
  }
  assert.throws(() => pruefeManifest({ prs: [pr(1), pr(1)] }), /twice/);
  assert.throws(() => pruefeManifest({ prs: [] }));
});

test('Ergebnis: feste Reihenfolge, höchste Stufe, kein Auszug aus fremdem Code', () => {
  const b = (regel, stufe, datei) => ({ regel, stufe, datei, zeile: 1, auszug: 'fremder Code', warum: 'x' });
  const eins = kurz([b('r/b', 'warn', 'y'), b('r/a', 'block', 'x')]);
  assert.deepEqual(eins, kurz([b('r/a', 'block', 'x'), b('r/b', 'warn', 'y')]));
  assert.equal(eins.level, 'block');
  assert.ok(!JSON.stringify(eins).includes('fremder'));
  assert.equal(kurz([]).level, 'clean');
});

test('Tabelle zählt jeden PR einmal; Vergleich findet Abweichungen', () => {
  const e = [{ repo: 'a/b', number: 1, files: 2, level: 'warn', findings: [{}, {}] }, { repo: 'a/b', number: 2, files: 3, level: 'clean', findings: [] }];
  const gesamt = tabelle([pr(1, { bot: true }), pr(2)], e).at(-1);
  assert.deepEqual([gesamt.prs, gesamt.files, gesamt.block, gesamt.warn, gesamt.clean, gesamt.bots], [2, 5, 0, 1, 1, 1]);
  assert.deepEqual(vergleiche(e, structuredClone(e)), []);
  assert.deepEqual(vergleiche(e, [{ ...e[0], level: 'block' }]), ['a/b#1: differs', 'a/b#2: missing in the new run']);
});

test('Einordnung: fehlende, überzählige und unbegründete Einträge fallen auf', () => {
  const f = { rule: 'r/a', level: 'warn', file: 'x', line: 1 };
  const z = { repo: 'a/b', number: 1, findings: [f] };
  const k = schluessel(z, f);
  const ohne = { differences: [] };
  assert.deepEqual(pruefeEinordnung([z], ohne, { [k]: { verdict: 'false-alarm', why: 'reason' } }), []);
  assert.equal(pruefeEinordnung([z], ohne, {}).length, 1);
  assert.equal(pruefeEinordnung([z], ohne, { [k]: { verdict: 'ok', why: 'reason' } }).length, 1);
  assert.equal(pruefeEinordnung([], ohne, { [k]: { verdict: 'false-alarm', why: 'reason' } }).length, 1);
});

test('API-Weg: gespeicherte Unterschiede ersetzen das lokale Ergebnis, Befunde zählen einmal', () => {
  const f = (rule) => ({ rule, level: 'warn', file: 'x', line: 1 });
  const lokal = [{ repo: 'a/b', number: 1, files: 1, level: 'warn', findings: [f('r/a')] }, { repo: 'a/b', number: 2, files: 1, level: 'clean', findings: [] }];
  const check = { differences: [{ repo: 'a/b', number: 2, level: 'warn', findings: [f('r/b')] }] };
  assert.deepEqual(apiErgebnis(lokal, check).map((z) => z.level), ['warn', 'warn']);
  assert.deepEqual(alleBefunde(lokal, check).map((a) => a.weg), ['both', 'API only']);
  assert.equal(pruefeEinordnung(lokal, check, {}).length, 2);
});

test('Gespeicherter Feldtest: vollständig, eingeordnet, Seite und README stimmen mit den Daten überein', async () => {
  const [m, e, k, a] = await Promise.all([lies(ORT.manifest), lies(ORT.ergebnis), lies(ORT.einordnung), lies(ORT.api)]);
  pruefeManifest(m);
  assert.deepEqual(e.map((z) => `${z.repo}#${z.number}`), m.prs.map((p) => `${p.repo}#${p.number}`));
  assert.deepEqual(pruefeEinordnung(e, a, k), []);
  assert.equal(a.checked, e.length);
  assert.equal(await readFile(ORT.seite, 'utf8'), seite(m, e, k, a), 'docs/FIELD-TEST.md: node scripts/feldtest.mjs report');
  assert.ok((await readFile('README.md', 'utf8')).includes(uebersicht(m.prs, apiErgebnis(e, a))), 'README: Tabelle des Feldtests ist veraltet');
});

test('Aufruf über einen Symlink-Pfad läuft wirklich, statt still mit 0 zu enden', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'schleuse-feld-'));
  try {
    const link = path.join(dir, 'link');
    symlinkSync(fileURLToPath(new URL('..', import.meta.url)), link);
    const r = spawnSync(process.execPath, [path.join(link, 'scripts/feldtest.mjs'), 'unsinn'], { encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /Usage: node scripts\/feldtest\.mjs/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
