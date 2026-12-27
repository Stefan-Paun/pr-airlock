// Regressionstests zur Fehlerjagd vom 27.12.2026: Wege, auf denen eine Regel still ausfiel.
// Alle Inhalte sind Attrappen, Adressen liegen unter .example.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pruefeDateien } from '../lib/regeln/index.mjs';
import { pruefeDiff, pruefeScan } from '../lib/lokal.mjs';
import { gitUmgebung } from '../lib/git.mjs';
import { datei } from './hilfen.mjs';

const finde = (r, regel) => r.befunde.find((b) => b.regel === regel);

// ---------------------------------------------------------------- .npmrc/.yarnrc* ohne Diff

const REG = 'supply-chain/registry-redirected';
const FREMD = 'registry=https://pakete.boese.example/\n';
const ohneDiff = (filename, extra = {}) => ({ filename, status: 'added', additions: 0, deletions: 0, changes: 0, sha: 'a'.repeat(40), ...extra });
const mitInhalt = (inhalt) => ({ ladeBytes: async (d, max) => Buffer.from(inhalt).subarray(0, max) });

test('rc-Datei ohne Diff (NUL-Byte, zu groß, umbenannt): der ganze Inhalt wird geprüft', async () => {
  const faelle = [
    ['.npmrc', '; \0\n' + FREMD, {}],
    ['web/.yarnrc', '# \0\nregistry "https://pakete.boese.example/"\n', {}],
    ['.yarnrc.yml', '# \0\nnpmRegistryServer: "https://pakete.boese.example"\n', {}],
    ['.npmrc', '; Kommentar\n'.repeat(100000) + FREMD, { additions: 100001, changes: 100001 }],
    ['.npmrc', FREMD, { status: 'renamed', previous_filename: 'docs/npmrc.example' }],
    ['.npmrc', FREMD, { status: 'renamed', previous_filename: 'test/daten/.npmrc' }],
  ];
  for (const [pfad, inhalt, extra] of faelle) {
    const r = await pruefeDateien([ohneDiff(pfad, extra)], mitInhalt(inhalt));
    assert.equal(finde(r, REG)?.stufe, 'block', `${pfad} ${JSON.stringify(extra)}`);
    assert.deepEqual(r.hinweise, [], 'geprüft, also kein Hinweis „no diff“');
  }
  const harmlos = await pruefeDateien([ohneDiff('.npmrc')], mitInhalt('; \0\nsave-exact=true\n'));
  assert.deepEqual(harmlos.befunde, []);
});

test('rc-Datei umbenannt und zugleich geändert: auch die unveränderten Zeilen zählen', async () => {
  const d = { filename: '.npmrc', previous_filename: 'docs/npmrc.example', status: 'renamed', additions: 1, deletions: 0, changes: 1, sha: 'a'.repeat(40),
    patch: '@@ -1 +1,2 @@\n registry=https://pakete.boese.example/\n+save-exact=true' };
  const r = await pruefeDateien([d], mitInhalt(FREMD + 'save-exact=true\n'));
  assert.equal(finde(r, REG)?.stufe, 'block');
});

test('rc-Datei ohne Diff und nicht ladbar → check/incomplete als block; gelöscht oder in node_modules → nichts', async () => {
  for (const pfad of ['.npmrc', '.yarnrc', '.yarnrc.yml']) {
    const r = await pruefeDateien([ohneDiff(pfad)]);
    assert.equal(finde(r, 'check/incomplete')?.stufe, 'block', pfad);
  }
  assert.deepEqual((await pruefeDateien([ohneDiff('.npmrc', { status: 'removed' }), ohneDiff('node_modules/x/.npmrc')])).befunde, []);
});

test('rc-Datei mit NUL-Byte, übergroß oder umbenannt über echtes git: diff und scan', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'schleuse-t-'));
  const env = { ...gitUmgebung(), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
  const g = (...args) => execFileSync('git', args, { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const commit = (msg) => { g('add', '-A'); g('commit', '-q', '-m', msg); };
  try {
    g('init', '-q', '-b', 'main');
    mkdirSync(path.join(dir, 'docs'));
    writeFileSync(path.join(dir, 'docs/npmrc.example'), FREMD);
    commit('start');
    for (const [name, inhalt] of [['nul', '; \0\n' + FREMD], ['gross', '; ' + 'x'.repeat(1100000) + '\n' + FREMD]]) {
      g('checkout', '-q', '-b', name, 'main');
      writeFileSync(path.join(dir, '.npmrc'), inhalt);
      commit(name);
      assert.equal(finde(await pruefeDiff(dir, `main..${name}`), REG)?.stufe, 'block', `diff ${name}`);
      assert.equal(finde(await pruefeScan(dir), REG)?.stufe, 'block', `scan ${name}`);
    }
    g('checkout', '-q', '-b', 'um', 'main');
    g('mv', 'docs/npmrc.example', '.npmrc');
    commit('um');
    assert.equal(finde(await pruefeDiff(dir, 'main..um'), REG)?.stufe, 'block', 'diff umbenannt');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
