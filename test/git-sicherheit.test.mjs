// Der Prüfer darf aus dem geprüften Repo nichts ausführen lassen: Hooks, fsmonitor, Pager, externe Diff-Treiber,
// textconv und Filter stehen hier in .git/config bzw. .gitattributes – ihre Skripte schreiben nur eine Marker-Datei.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, chmodSync, readdirSync, readFileSync, appendFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pruefeDiff, pruefeScan } from '../lib/lokal.mjs';
import { git, gitUmgebung, GIT_SCHALTER } from '../lib/git.mjs';
import { konfigAusMergeBase } from '../lib/konfig/git.mjs';
import { pseudoBlob, fuellung } from './hilfen.mjs';

const BASIS = { ...gitUmgebung(), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
const g = (cwd, ...a) => execFileSync('git', a, { cwd, env: BASIS, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const boese = 'export default {};' + fuellung(507) + pseudoBlob(3000) + 'fromCharCode(';

function vergiftetesRepo() {
  const wurzel = mkdtempSync(path.join(os.tmpdir(), 'schleuse-s-'));
  const repo = path.join(wurzel, 'repo');
  const marker = path.join(wurzel, 'marker');
  mkdirSync(marker);
  mkdirSync(repo);
  const skript = path.join(wurzel, 'harmlos.sh');
  writeFileSync(skript, `#!/bin/sh\necho "$0 $*" >> "${marker}/ausgefuehrt"\ncat\n`);
  chmodSync(skript, 0o755);
  g(repo, 'init', '-q', '-b', 'main');
  writeFileSync(path.join(repo, 'a.txt'), '1\n');
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'start');
  g(repo, 'checkout', '-q', '-b', 'f');
  writeFileSync(path.join(repo, '.gitattributes'), '*.mjs diff=boese filter=boese\n*.txt diff=boese\n*.js diff=boese\n');
  writeFileSync(path.join(repo, 'postcss.config.mjs'), boese + '\n');
  writeFileSync(path.join(repo, 'a.txt'), '2\n');
  writeFileSync(path.join(repo, '.schleuse.json'), '{}\n');
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'pr');
  // Konfiguration und Hooks, wie sie ein geklontes/fremdes .git enthalten könnte
  appendFileSync(path.join(repo, '.git', 'config'), [
    '[core]', `\tfsmonitor = ${skript}`, `\tpager = ${skript}`, `\tsshCommand = ${skript}`, `\thooksPath = ${path.join(wurzel, 'hooks')}`,
    '[diff]', `\texternal = ${skript}`,
    '[diff "boese"]', `\ttextconv = ${skript}`, `\tcachetextconv = false`,
    '[filter "boese"]', `\tclean = ${skript}`, `\tsmudge = ${skript}`, '\trequired = true',
    '[alias]', `\tlog = !${skript}`,
  ].join('\n') + '\n');
  mkdirSync(path.join(wurzel, 'hooks'));
  for (const h of ['post-checkout', 'post-merge', 'pre-commit', 'reference-transaction', 'post-index-change']) {
    writeFileSync(path.join(wurzel, 'hooks', h), `#!/bin/sh\necho ${h} >> "${marker}/ausgefuehrt"\n`);
    chmodSync(path.join(wurzel, 'hooks', h), 0o755);
    writeFileSync(path.join(repo, '.git', 'hooks', h), `#!/bin/sh\necho ${h} >> "${marker}/ausgefuehrt"\n`);
    chmodSync(path.join(repo, '.git', 'hooks', h), 0o755);
  }
  return { wurzel, repo, marker };
}
const ausgefuehrt = (marker) => readdirSync(marker).length > 0;

test('Gegenprobe: ohne Schutz würde die präparierte Konfiguration etwas ausführen', () => {
  const { wurzel, repo, marker } = vergiftetesRepo();
  try {
    // Normales git mit Stefans-artiger Standard-Umgebung, aber ohne unsere Schalter: Textconv bzw. externer Diff laufen.
    execFileSync('git', ['--no-pager', 'diff', 'main', 'f'], { cwd: repo, env: { ...BASIS }, stdio: 'ignore' });
    assert.ok(ausgefuehrt(marker), 'Testaufbau ist wirkungslos – sonst beweist der Haupttest nichts');
  } finally { rmSync(wurzel, { recursive: true, force: true }); }
});

test('diff und scan lösen nichts aus, finden aber trotzdem den Befund', async () => {
  const { wurzel, repo, marker } = vergiftetesRepo();
  try {
    const r = await pruefeDiff(repo, 'main..f');
    assert.ok(r.befunde.some((b) => b.datei === 'postcss.config.mjs' && b.stufe === 'block'));
    const s = await pruefeScan(repo);
    assert.ok(s.befunde.some((b) => b.datei === 'postcss.config.mjs' && b.stufe === 'block'));
    assert.deepEqual(readdirSync(marker), [], 'es darf kein Skript gelaufen sein');
    assert.equal(existsSync(path.join(marker, 'ausgefuehrt')), false);
  } finally { rmSync(wurzel, { recursive: true, force: true }); }
});

/**
 * Als Teil-Klon markiert, die Objekte `fehlt` (Pfade in HEAD) sind weg: git holt sie sonst selbst nach und startet dafür
 * das Programm aus remote.origin.url. Die Einstellung für ext ist genauer als protocol.allow=never und gewinnt gegen sie.
 */
function teilKlon(fehlt) {
  const { wurzel, repo, marker } = vergiftetesRepo();
  g(repo, 'checkout', '-q', '-f', 'f');
  for (const pfad of fehlt) {
    const sha = g(repo, 'rev-parse', `HEAD:${pfad}`).trim();
    rmSync(path.join(repo, '.git', 'objects', sha.slice(0, 2), sha.slice(2)), { force: true });
  }
  const skript = path.join(wurzel, 'netz.sh'); // schreibt nur die Marker-Datei und endet sofort, damit git nicht wartet
  writeFileSync(skript, `#!/bin/sh\necho netz >> "${marker}/ausgefuehrt"\nexit 1\n`);
  chmodSync(skript, 0o755);
  const konfig = path.join(repo, '.git', 'config');
  writeFileSync(konfig, readFileSync(konfig, 'utf8').replace('repositoryformatversion = 0', 'repositoryformatversion = 1') + [
    '[extensions]', '\tpartialClone = origin', '[protocol "ext"]', '\tallow = always',
    '[remote "origin"]', `\turl = ext::${skript}`, '\tpromisor = true', '\tpartialclonefilter = blob:none',
  ].join('\n') + '\n');
  rmSync(marker, { recursive: true, force: true }); mkdirSync(marker);
  return { wurzel, repo, marker };
}

test('Teil-Klon mit fehlendem Objekt: git holt nichts nach und startet das Programm aus remote.origin.url nicht', async () => {
  const { wurzel, repo, marker } = teilKlon(['a.txt', '.schleuse.json']);
  try {
    // Es darf mit einem Fehler enden (das Objekt fehlt ja), nur laufen darf nichts.
    for (const [name, lauf] of [
      ['diff', () => pruefeDiff(repo, 'main..f')],
      ['scan', () => pruefeScan(repo)],
      ['cat-file', () => git(repo, ['cat-file', 'blob', 'f:a.txt'])],
      ['--base (Konfiguration vom Merge-Base)', () => konfigAusMergeBase('f', { cwd: repo })],
    ]) {
      await lauf().catch(() => {});
      assert.deepEqual(readdirSync(marker), [], name);
    }
    // Jede der beiden Sperren genügt allein; ältere git-Versionen kennen GIT_NO_LAZY_FETCH nicht.
    for (const ohne of ['GIT_NO_LAZY_FETCH', 'GIT_ALLOW_PROTOCOL']) {
      const { [ohne]: _, ...env } = gitUmgebung();
      await git(repo, ['cat-file', 'blob', 'f:a.txt'], { env }).catch(() => {});
      assert.deepEqual(readdirSync(marker), [], `ohne ${ohne}`);
    }
    const { GIT_NO_LAZY_FETCH: _a, GIT_ALLOW_PROTOCOL: _b, ...offen } = gitUmgebung();
    await git(repo, ['cat-file', 'blob', 'f:a.txt'], { env: offen }).catch(() => {});
    assert.ok(ausgefuehrt(marker), 'Gegenprobe: ohne beide Sperren läuft das Programm');
  } finally { rmSync(wurzel, { recursive: true, force: true }); }
});

/** Entfernt ein loses Objekt, wie es in einem Teil-Klon oder einem beschädigten Repo fehlt. */
const entferne = (repo, sha) => rmSync(path.join(repo, '.git', 'objects', sha.slice(0, 2), sha.slice(2)));

test('Konfiguration an der Basis nicht lesbar: --base bricht ab, scan meldet config/invalid, nie still der Standard', async () => {
  const wurzel = mkdtempSync(path.join(os.tmpdir(), 'schleuse-k-'));
  const bin = new URL('../bin/schleuse.mjs', import.meta.url).pathname;
  const neu = (name) => {
    const repo = path.join(wurzel, name);
    mkdirSync(repo);
    g(repo, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(repo, 'a.js'), '1\n'); g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'ohne');
    writeFileSync(path.join(repo, '.schleuse.json'), '{"version":1}\n'); g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'mit');
    g(repo, 'checkout', '-q', '-b', 'f');
    writeFileSync(path.join(repo, 'a.js'), '2\n'); g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'f');
    return repo;
  };
  try {
    for (const [name, objekt] of [['datei', 'main:.schleuse.json'], ['baum', 'main^{tree}']]) {
      const repo = neu(name);
      assert.equal((await konfigAusMergeBase('main', { cwd: repo })).text.toString(), '{"version":1}\n');
      assert.equal((await konfigAusMergeBase('main~1', { cwd: repo })).text, null, 'gibt es dort nicht: kein Fehler');
      entferne(repo, g(repo, 'rev-parse', objekt).trim());
      await assert.rejects(konfigAusMergeBase('main', { cwd: repo }), /\.schleuse\.json at the merge-base [0-9a-f]{7} is not readable: git /, name);
      for (const args of [['config', 'show', '--base', 'main'], ['files', 'a.js', '--base', 'main']]) {
        const r = spawnSync(process.execPath, [bin, ...args], { cwd: repo, encoding: 'utf8' });
        assert.deepEqual([r.status, r.stdout], [2, ''], `${name}: ${args.join(' ')}`);
      }
      const scan = await pruefeScan(repo, { basis: 'main' }).catch((e) => e);
      if (name === 'baum') assert.ok(scan.befunde?.some((b) => b.regel === 'config/invalid'), `scan: ${scan.message ?? 'ohne config/invalid'}`);
      else assert.match(scan.message, /^Some objects are missing here, .*git fetch --refetch --no-filter$/, 'behauptet keinen Teil-Klon: Das hier ist keiner');
    }
  } finally { rmSync(wurzel, { recursive: true, force: true }); }
});

test('der git-Wrapper erlaubt nur lesende Objekt-Befehle (kein status/checkout/add: Filter und fsmonitor bleiben unberührt)', async () => {
  const { wurzel, repo, marker } = vergiftetesRepo();
  try {
    for (const befehl of ['status', 'checkout', 'add', 'commit', 'log', 'config', 'clone', 'fetch', 'submodule']) {
      await assert.rejects(git(repo, [befehl]), /not allowed/, befehl);
    }
    await git(repo, ['rev-parse', 'HEAD']);
    await git(repo, ['diff', '--no-ext-diff', '--no-textconv', 'main', 'f', '--']);
    assert.deepEqual(readdirSync(marker), []);
    execFileSync('git', ['status', '--porcelain'], { cwd: repo, env: { ...BASIS }, stdio: 'ignore' });
    assert.ok(ausgefuehrt(marker), 'Gegenprobe: ohne Schutz läuft die präparierte Konfiguration bei status');
  } finally { rmSync(wurzel, { recursive: true, force: true }); }
});

test('Umgebung: nur Allowlist, GIT_*-Variablen des Aufrufers (GIT_DIR, GIT_EXTERNAL_DIFF, GIT_SSH_COMMAND …) kommen nicht durch', () => {
  const env = gitUmgebung({ PATH: '/bin', HOME: '/home/x', GIT_DIR: '/boese', GIT_EXTERNAL_DIFF: 'x', GIT_SSH_COMMAND: 'x', GIT_ASKPASS: 'x', EDITOR: 'x' });
  assert.deepEqual(Object.keys(env).filter((k) => /^(GIT_DIR|GIT_EXTERNAL_DIFF|GIT_SSH_COMMAND|GIT_ASKPASS|EDITOR)$/.test(k)), []);
  assert.equal(env.GIT_CONFIG_NOSYSTEM, '1');
  assert.equal(env.GIT_CONFIG_GLOBAL, os.devNull);
  assert.equal(env.GIT_LITERAL_PATHSPECS, '1');
  assert.ok(GIT_SCHALTER.includes('--no-pager'));
  assert.ok(GIT_SCHALTER.includes('core.fsmonitor=false'));
});

test('Quelltext: unsichtbare Zeichen und Bidi-Zeichen stehen nur als Escape da', () => {
  const wurzel = new URL('../', import.meta.url);
  for (const ordner of ['bin', 'lib', 'scripts', 'test']) {
    for (const f of readdirSync(new URL(ordner, wurzel), { recursive: true }).filter((x) => x.endsWith('.mjs'))) {
      const zeilen = readFileSync(new URL(`${ordner}/${f}`, wurzel), 'utf8').split('\n');
      assert.equal(zeilen.findIndex((z) => /[\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/.test(z)) + 1, 0, `${ordner}/${f}, Zeile`);
    }
  }
});

test('Quelltext: keine Shell – weder exec noch shell: true', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const f of ['../lib/git.mjs', '../lib/lokal.mjs', '../lib/konfig/git.mjs']) {
    const t = (await readFile(new URL(f, import.meta.url), 'utf8')).replace(/\/\/.*$/gm, '');
    assert.ok(!/(?<![.\w])exec(Sync|File|FileSync)?\b|shell:\s*true/.test(t), f);
    assert.match(t, /spawn\(|git\(/);
  }
});
