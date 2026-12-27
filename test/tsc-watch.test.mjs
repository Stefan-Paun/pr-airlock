// tsc-Watcher in .vscode/tasks.json: nur der eindeutig harmlose Fall sinkt von block auf warn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pruefeDateien } from '../lib/regeln/index.mjs';
import { toSarif } from '../lib/bericht/sarif.mjs';
import { datei } from './hilfen.mjs';

const PFAD = '.vscode/tasks.json';
const task = (extra = {}, command = 'npx tsc --watch') => ({ label: 'watch', type: 'shell', command, runOptions: { runOn: 'folderOpen' }, ...extra });
const zeilen = (tasks) => JSON.stringify({ version: '2.0.0', tasks }, null, 2).split('\n');
const stufe = async (z, dazu = []) => (await pruefeDateien([datei(PFAD, z), ...dazu])).befunde.find((b) => b.regel === 'autostart/vscode-task')?.stufe;

test('reine tsc-Watcher mit folderOpen: warn statt block', async () => {
  for (const c of ['tsc -w', 'npx tsc --watch', 'npx --no-install tsc --noEmit --watch', 'pnpm exec tsc -b -w', 'yarn exec tsc -p tsconfig.build.json --watch', 'tsc --watch --project packages/a']) {
    assert.equal(await stufe(zeilen([task({ isBackground: true, problemMatcher: '$tsc-watch', group: { kind: 'build', isDefault: true } }, c)])), 'warn', c);
  }
});

test('alles, was ein anderes Programm starten kann, bleibt block', async () => {
  for (const c of ['yarn tsc --watch', 'pnpm tsc --watch', 'node x.js', 'npx tsc', 'npx tsc --watch && node x.js', 'npx tsc --watch; x', 'npx tsc --watch | x', 'npx tsc --watch $(x)', './tsc --watch', 'npx tsc-x --watch', 'npx -p andere tsc --watch', 'npx tsc --watch\u00a0x', 'npx tsc --watch --plugins x']) {
    assert.equal(await stufe(zeilen([task({}, c)])), 'block', c);
  }
  for (const extra of [{ args: ['x'] }, { options: { cwd: 'x' } }, { options: { env: { PATH: 'x' } } }, { windows: { command: 'x' } }, { osx: { command: 'npx tsc --watch' } }, { dependsOn: ['x'] }, { type: 'anders' }]) {
    assert.equal(await stufe(zeilen([task(extra)])), 'block', JSON.stringify(extra));
  }
  assert.equal(await stufe(zeilen([task(), task({}, 'node x.js')])), 'block', 'zweiter Task');
  const mitEinschub = (z) => zeilen([task()]).flatMap((t) => (t.includes('"command"') ? [t, z] : [t]));
  assert.equal(await stufe(mitEinschub('"comm\\u0061nd": "node x.js",')), 'block', 'Escape im Schlüssel');
  assert.equal(await stufe(mitEinschub('"command" /* : */ : "node x.js",')), 'block', 'Kommentar');
  assert.equal(await stufe(mitEinschub('"label": ":", "command": "node x.js",')), 'block', 'zwei Felder in einer Zeile');
});

test('ändert der PR, welches Programm hinter tsc steht, bleibt es block', async () => {
  for (const p of ['tsc.cmd', 'npx.cmd', 'node_modules/.bin/tsc', 'node_modules/typescript/lib/tsc.js', 'node_modules', 'package.json', 'packages/a/package.json', 'Package.JSON', 'pac\u212aage.json',
    'package.yaml', 'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', '.npmrc', '.yarnrc', '.yarnrc.yml', '.yarn/releases/yarn.cjs', '.pnpmfile.cjs', 'pnpm-workspace.yaml', '.pnp.cjs', '.vscode/settings.json']) {
    assert.equal(await stufe(zeilen([task()]), [datei(p, ['x'])]), 'block', p);
  }
  // Nur der Dateiname zählt: Ein Escape im Inhalt oder ein fehlender Diff hilft nicht.
  assert.equal(await stufe(zeilen([task()]), [datei('package.json', ['  "bin": { "\\u0074sc": "x.js" }'])]), 'block', 'Escape');
  assert.equal(await stufe(zeilen([task()]), [datei('package.json', [], { patch: undefined })]), 'block', 'ohne Diff');
  for (const p of ['src/a.ts', 'tsconfig.json', 'src/node.ts', 'docs/package.json.md']) {
    assert.equal(await stufe(zeilen([task()]), [datei(p, ['x'])]), 'warn', p);
  }
});

test('Manifest-Blobs zählen gegen den Blob-Deckel', async () => {
  let abrufe = 0;
  const viele = Array.from({ length: 5 }, (_, i) => ({ ...datei(`p${i}/package.json`, ['  "name": "x"']), sha: 'a'.repeat(40) }));
  await pruefeDateien(viele, { maxBlobs: 2, ladeBytes: async () => { abrufe++; return Buffer.from('{}'); } });
  assert.equal(abrufe, 2);
});

test('SARIF nennt die Version aus package.json', async () => {
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(toSarif(await pruefeDateien([])).runs[0].tool.driver.version, version);
});
