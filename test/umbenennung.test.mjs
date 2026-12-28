// Umbenannte Dateien: Kommt mit dem neuen Namen eine Regel dazu, wurde der Inhalt dafür noch nie geprüft. Dann zählt er ganz als neu.
// Alle Inhalte sind Attrappen aus hilfen.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pruefeDateien, risiko } from '../lib/regeln/index.mjs';
import { pruefeDiff } from '../lib/lokal.mjs';
import { gitUmgebung } from '../lib/git.mjs';
import { fuellung, pseudoBlob } from './hilfen.mjs';

const FUELLUNG = 'export default {};\n};' + fuellung(500) + pseudoBlob(1300) + '\n';
const RIESE = pseudoBlob(3000) + 'Function(\n';
const rein = (previous_filename, filename, mehr = {}) => ({ filename, previous_filename, status: 'renamed', additions: 0, deletions: 0, changes: 0, sha: 'a'.repeat(40), ...mehr });
const mitZeile = (alt, neu) => rein(alt, neu, { additions: 1, changes: 1, patch: '@@ -1 +1,2 @@\n export default {};\n+// neu' });
const pruefe = async (d, inhalt) => {
  const geladen = [];
  const r = await pruefeDateien([d], { ladeBytes: async (x, max) => { geladen.push(x.filename); return inhalt === null ? null : Buffer.from(inhalt).subarray(0, max); } });
  return { ...r, geladen, stufen: Object.fromEntries(r.befunde.map((b) => [b.regel, b.stufe])) };
};

test('Umbenannt in eine Datei, für die mehr Regeln gelten: der ganze Inhalt wird geprüft, auch wenn der PR sonst nur eine Zeile ändert', async () => {
  for (const bau of [rein, mitZeile]) {
    for (const [alt, neu, inhalt, regel, stufe] of [
      ['notes.txt', 'postcss.config.cjs', FUELLUNG, 'appended/padding', 'block'],
      ['docs/beispiel.md', 'src/index.js', FUELLUNG, 'appended/padding', 'block'],
      ['src/helfer.js', 'eslint.config.js', RIESE, 'appended/huge-line', 'block'], // als normale Quelldatei nur warn
      ['daten/paket.json', 'package.json', '{\n  "scripts": {\n    "postinstall": "node -e \\"1\\""\n  }\n}\n', 'autostart/npm-lifecycle', 'block'],
      ['docs/einstellungen.json', '.vscode/settings.json', '{ "task.allowAutomaticTasks": "on" }', 'autostart/vscode-settings', 'warn'],
      ['docs/lauf.xml', '.idea/workspace.xml', '<component name="StartupTask"/>', 'autostart/idea', 'warn'],
    ]) assert.equal((await pruefe(bau(alt, neu), inhalt)).stufen[regel], stufe, `${bau.name}: ${alt} → ${neu}`);
  }
});

test('Normales Verschieben und Umbenennen lädt nichts und meldet nichts', async () => {
  for (const [alt, neu] of [['src/a.js', 'lib/b.js'], ['src/a.js', 'src/a.ts'], ['notes.txt', 'docs/notes.md'], ['web/next.config.js', 'apps/web/next.config.mjs'], ['src/app.js', 'dist/app.js'], ['dist/app.js', 'src/app.js'], ['a/package.json', 'b/package.json'], ['eslint.config.js', 'src/alt.js']]) {
    const r = await pruefe(rein(alt, neu), FUELLUNG + RIESE);
    assert.deepEqual([r.geladen, r.befunde, r.hinweise], [[], [], []], `${alt} → ${neu}`);
  }
});

test('Der Inhalt der umbenannten Datei fehlt → check/incomplete als block, und sie kommt vor den Bildern dran', async () => {
  const d = rein('notes.txt', 'postcss.config.cjs');
  assert.deepEqual((await pruefe(d, null)).stufen, { 'check/incomplete': 'block' });
  assert.equal(risiko(d), 0);
  assert.equal(risiko(rein('a.css', 'b.css')), 2);
  assert.deepEqual((await pruefe({ ...d, previous_filename: undefined }, FUELLUNG)).stufen, { 'appended/padding': 'block' }, 'alter Name unbekannt: im Zweifel lesen');
});

test('Erst der neue Name macht ein Manifest oder Lockfile daraus → „not checkable“, Verschieben nicht', async () => {
  for (const [alt, neu, erwartet] of [['vorlage.json', 'package.json', 'warn'], ['vorlage.txt', 'package-lock.json', 'warn'], ['alt.yaml', 'pnpm-lock.yaml', 'warn'],
    ['a/package-lock.json', 'package-lock.json', undefined], ['package-lock.json', 'npm-shrinkwrap.json', undefined], ['a/yarn.lock', 'b/yarn.lock', undefined]]) {
    const r = await pruefe(rein(alt, neu), '{}\n');
    assert.equal(r.stufen['check/incomplete'], erwartet, `${alt} → ${neu}`);
    if (erwartet) assert.match(r.befunde[0].warum, /only its new name makes it/);
  }
});

test('Über echtes git: erst eine harmlose Textdatei, dann nur umbenannt', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'schleuse-t-'));
  const env = { ...gitUmgebung(), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
  const g = (...args) => execFileSync('git', args, { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    g('init', '-q', '-b', 'main');
    writeFileSync(path.join(dir, 'notes.dat'), FUELLUNG); g('add', 'notes.dat'); g('commit', '-q', '-m', 'eins');
    g('mv', 'notes.dat', 'postcss.config.cjs'); g('commit', '-q', '-m', 'zwei');
    const r = await pruefeDiff(dir, 'HEAD~1..HEAD');
    assert.deepEqual(r.befunde.map((b) => [b.datei, b.regel, b.stufe]), [['postcss.config.cjs', 'appended/padding', 'block']]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
