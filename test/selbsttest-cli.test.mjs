import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from '../bin/schleuse.mjs';
import { selbsttest, heute } from '../lib/selbsttest/index.mjs';
import { quoteText, alsMarkdown } from '../lib/selbsttest/bericht.mjs';
import { werte } from '../lib/selbsttest/auswertung.mjs';

const exec = promisify(execFile);
const BIN = new URL('../bin/schleuse.mjs', import.meta.url).pathname;
const METRICS = new URL('../docs/METRICS.md', import.meta.url);

async function lauf(args) {
  try { const r = await exec(process.execPath, [BIN, ...args], { maxBuffer: 8 * 1024 * 1024 }); return { code: 0, ...r }; } catch (e) { return { code: e.code, stdout: e.stdout, stderr: e.stderr }; }
}

/** Kleiner Korpus im Temp-Ordner: { 'boese/name': { fall, dateien } }. */
async function miniKorpus(faelle) {
  const wurzel = await mkdtemp(path.join(os.tmpdir(), 'schleuse-mini-'));
  for (const [ort, { fall, dateien = {} }] of Object.entries(faelle)) {
    const ordner = path.join(wurzel, ort);
    await mkdir(ordner, { recursive: true });
    await writeFile(path.join(ordner, 'fall.json'), JSON.stringify(fall));
    for (const [n, t] of Object.entries(dateien)) await writeFile(path.join(ordner, n), t);
  }
  return wurzel;
}
const gitignoreFall = (kennung, zeile) => ({
  fall: { kennung, art: 'boese', warum: '.gitignore versteckt ein Skript', erwartet: [{ regel: 'project/gitignore-hide', stufe: 'warn' }], dateien: [{ pfad: '.gitignore', diff: '1.diff' }] },
  dateien: { '1.diff': `@@ -1,1 +1,2 @@\n node_modules/\n+${zeile}\n` },
});
const guterFall = (kennung, zeile) => ({
  fall: { kennung, art: 'gut', warum: 'ein ganz normales Skript', dateien: [{ pfad: 'package.json', diff: '1.diff' }] },
  dateien: { '1.diff': `@@ -1,1 +1,2 @@\n   "scripts": {\n+${zeile}\n` },
});

test('parseArgs: selftest mit Optionen, falsche Kombinationen werden abgelehnt', () => {
  const o = parseArgs(['selftest', '--format', 'md', '--rule', 'appended/*', '--rule', 'marker/*', '--date', '2026-11-27']);
  assert.equal(o.befehl, 'selftest');
  assert.equal(o.format, 'md');
  assert.deepEqual(o.regel, ['appended/*', 'marker/*']);
  assert.throws(() => parseArgs(['selftest', '--format', 'html']), /--format/);
  assert.throws(() => parseArgs(['selftest', '--date', '27.11.2026']), /--date/);
  assert.throws(() => parseArgs(['selftest', 'extra']), /no arguments/);
  assert.throws(() => parseArgs(['selftest', '--fail-on', 'warn']), /only --format/);
  assert.throws(() => parseArgs(['scan', '--format', 'md']), /only apply to selftest/);
});

test('quoteText: immer mit Zähler und Nenner, nie fälschlich 0 % oder 100 %', () => {
  assert.equal(quoteText({ zaehler: 57, nenner: 58 }), '98% (57/58)');
  assert.equal(quoteText({ zaehler: 199, nenner: 200 }), '99% (199/200)');
  assert.equal(quoteText({ zaehler: 1, nenner: 300 }), '1% (1/300)');
  assert.equal(quoteText({ zaehler: 0, nenner: 63 }), '0% (0/63)');
  assert.equal(quoteText({ zaehler: 0, nenner: 0 }), 'n/a (0/0)');
});

test('selftest CLI auf dem mitgelieferten Korpus: bestanden, Exit 0, alle Formate', async () => {
  const text = await lauf(['selftest']);
  assert.equal(text.code, 0, text.stderr);
  assert.match(text.stdout, /Result: passed/);
  assert.match(text.stdout, /appended\/padding\s+\d+% \(\d+\/\d+\)/);
  const json = await lauf(['selftest', '--format', 'json', '--rule', 'disguise/*']);
  assert.equal(json.code, 0);
  const j = JSON.parse(json.stdout);
  assert.ok(j.rules.every((r) => r.id.startsWith('disguise/')));
  assert.deepEqual(j.hygiene, []);
  const md = await lauf(['selftest', '--format', 'md', '--date', '2001-02-03']);
  assert.equal(md.code, 0);
  assert.match(md.stdout, /^# Metrics\n\nGenerated on 2001-02-03/);
});

test('selftest Exit-Codes: fehlender Befund 1, Fehlalarm 1, Hygiene-Verstoß 1, kaputter Korpus 2', async () => {
  const sauber = await miniKorpus({ 'boese/treffer': gitignoreFall('treffer', 'config.bat'), 'gut/still': guterFall('still', '    "lint": "eslint .",') });
  const fehlt = await miniKorpus({ 'boese/verfehlt': gitignoreFall('verfehlt', 'cache/') });
  const alarm = await miniKorpus({ 'boese/treffer': gitignoreFall('treffer', 'config.bat'), 'gut/laerm': guterFall('laerm', '    "postinstall": "node x.js",') });
  const schmutzig = await miniKorpus({ 'boese/treffer': gitignoreFall('treffer', 'config.bat'), 'gut/adresse': guterFall('adresse', '    "docs": "open https://docs.beispiel-firma.io",') });
  const kaputt = await miniKorpus({ 'gut/kaputt': { fall: { kennung: 'anders', art: 'gut', warum: 'passt nicht zum Ordner', dateien: [] } } });
  try {
    assert.equal((await lauf(['selftest', '--corpus', sauber])).code, 0);
    const r1 = await lauf(['selftest', '--corpus', fehlt]);
    assert.equal(r1.code, 1);
    assert.match(r1.stdout, /verfehlt · missed · project\/gitignore-hide/);
    const r2 = await lauf(['selftest', '--corpus', alarm]);
    assert.equal(r2.code, 1);
    assert.match(r2.stdout, /laerm · false alarm · autostart\/npm-lifecycle/);
    const r3 = await lauf(['selftest', '--corpus', schmutzig]);
    assert.equal(r3.code, 1);
    assert.match(r3.stdout, /Corpus hygiene violated/);
    const r4 = await lauf(['selftest', '--corpus', kaputt]);
    assert.equal(r4.code, 2);
    assert.match(r4.stderr, /does not match the folder/);
  } finally {
    for (const w of [sauber, fehlt, alarm, schmutzig, kaputt]) await rm(w, { recursive: true, force: true });
  }
});

test('docs/METRICS.md passt zum Korpus (sonst: node bin/schleuse.mjs selftest --format md --date <heute> > docs/METRICS.md)', async () => {
  const eingecheckt = await readFile(METRICS, 'utf8');
  const datum = /^Generated on (\d{4}-\d{2}-\d{2}) /m.exec(eingecheckt)?.[1];
  assert.ok(datum, 'Datum der Erzeugung fehlt');
  const { stdout, code } = await selbsttest({ format: 'md', datum });
  assert.equal(code, 0);
  assert.equal(eingecheckt, stdout);
});

test('Markdown ist reproduzierbar und braucht ein Datum', () => {
  const w = werte([{ kennung: 'b1', art: 'boese', erwartet: [{ regel: 'appended/padding' }], bekannt: [] }], new Map([['b1', [{ regel: 'appended/padding', stufe: 'block' }]]]));
  assert.equal(alsMarkdown(w, { datum: '2026-01-02' }), alsMarkdown(w, { datum: '2026-01-02' }));
  assert.throws(() => alsMarkdown(w, {}), /date/);
  assert.match(heute(new Date(2026, 0, 5)), /^2026-01-05$/);
});

test('Review-Funde: ungültiges Datum, fremde Einträge im Korpus, Steuerzeichen im Pfad, JSON-escapte Adresse', async () => {
  const { pruefeHygiene } = await import('../lib/selbsttest/hygiene.mjs');
  const { ladeKorpus } = await import('../lib/selbsttest/korpus.mjs');
  const { symlink } = await import('node:fs/promises');
  assert.throws(() => parseArgs(['selftest', '--date', '2026-99-99']), /valid date/);
  await assert.rejects(selbsttest({ format: 'md', datum: '2026-02-30' }), /valid date/);
  assert.ok(pruefeHygiene('"url": "https:\\/\\/c2.beispiel-angreifer.ru\\/x"').length > 0);

  const mitDatei = await miniKorpus({ 'boese/treffer': gitignoreFall('treffer', 'config.bat') });
  await writeFile(path.join(mitDatei, 'boese', 'streu.txt'), 'x');
  const mitLink = await miniKorpus({ 'boese/treffer': gitignoreFall('treffer', 'config.bat') });
  await symlink(path.join(mitLink, 'boese', 'treffer'), path.join(mitLink, 'boese', 'link'));
  const steuer = await miniKorpus({ 'gut/steuer': { fall: { kennung: 'steuer', art: 'gut', warum: 'Pfad mit Steuerzeichen', dateien: [{ pfad: 'a\u001b]0;x\u0007.js', hex: '00' }] } } });
  const ohneStufe = await miniKorpus({ 'gut/still': { ...guterFall('still', '    "lint": "eslint .",'), fall: { ...guterFall('still', '').fall, bekannt: [{ art: 'fehlalarm', regel: 'autostart/npm-lifecycle', grund: 'Stufe fehlt hier absichtlich' }] } } });
  try {
    await assert.rejects(ladeKorpus(mitDatei), /not a case folder/);
    await assert.rejects(ladeKorpus(mitLink), /not a case folder/);
    await assert.rejects(ladeKorpus(steuer), /control characters/);
    await assert.rejects(ladeKorpus(ohneStufe), /bekannt\.stufe/);
    const r = await lauf(['selftest', '--corpus', steuer]);
    assert.equal(r.code, 2);
    assert.ok(!r.stderr.includes('\u001b'), 'keine Escape-Sequenz im Terminal');
  } finally {
    for (const w of [mitDatei, mitLink, steuer, ohneStufe]) await rm(w, { recursive: true, force: true });
  }
});
