// `schleuse patch`: Ausgabe von git diff und git format-patch als Text prüfen (#13). Alle Inhalte sind Attrappen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, renameSync, chmodSync, symlinkSync } from 'node:fs';
import { Readable } from 'node:stream';
import os from 'node:os';
import path from 'node:path';
import { zerlegePatch, pruefePatch, liesPatch } from '../lib/patchdatei.mjs';
import { pruefeDiff } from '../lib/lokal.mjs';
import { gitUmgebung } from '../lib/git.mjs';
import { toMarkdown } from '../lib/bericht/markdown.mjs';
import { parseArgs } from '../bin/schleuse.mjs';
import { fuellung, pseudoBlob } from './hilfen.mjs';

const BIN = new URL('../bin/schleuse.mjs', import.meta.url).pathname;
const SHA = 'a'.repeat(40);
const GIFT = 'export default config;' + fuellung(507) + pseudoBlob(1200);
const zeilen = (...z) => z.join('\n') + '\n';
const pruefe = (text, opts) => pruefePatch(Buffer.from(text), opts);
const regeln = (r) => r.befunde.map((b) => `${b.regel} ${b.stufe} ${b.datei}`).sort();
const neu = (pfad, ...inhalt) => zeilen(`diff --git a/${pfad} b/${pfad}`, 'new file mode 100644', 'index 0000000..1111111', '--- /dev/null', `+++ b/${pfad}`, `@@ -0,0 +1,${inhalt.length} @@`, ...inhalt.map((z) => '+' + z));
const geaendert = (pfad, alt, dann) => zeilen(`diff --git a/${pfad} b/${pfad}`, 'index 1111111..2222222 100644', `--- a/${pfad}`, `+++ b/${pfad}`, '@@ -1 +1 @@', `-${alt}`, `+${dann}`);
const mail = (nr, rumpf, kopf = []) => zeilen(`From ${SHA} Mon Sep 17 00:00:00 2001`, 'From: A <a@example.invalid>', `Subject: [PATCH ${nr}/2] x`, ...kopf, '') + rumpf + zeilen('-- ', '2.43.0', '');

/** Temporäres Repo; `fn` bekommt git, den Ordner und Schreibhilfen. */
async function mitRepo(fn) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'schleuse-t-'));
  const env = { ...gitUmgebung(), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
  const g = (...args) => execFileSync('git', args, { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 });
  const schreibe = (pfad, inhalt) => { mkdirSync(path.dirname(path.join(dir, pfad)), { recursive: true }); writeFileSync(path.join(dir, pfad), inhalt); };
  const commit = (msg) => { g('add', '-A'); g('commit', '-q', '-m', msg); };
  try { g('init', '-q', '-b', 'main'); return await fn({ dir, g, schreibe, commit }); } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('Ein Commit: dieselben Befunde wie `diff` (neu, geändert, umbenannt, leer, nur Modus, gelöscht)', async () => {
  await mitRepo(async ({ dir, g, schreibe, commit }) => {
    const lang = Array.from({ length: 30 }, (_, i) => `const wert${i} = ${i};`).join('\n') + '\n';
    schreibe('src/alt.js', lang); schreibe('next.config.mjs', 'export default config;\n'); schreibe('werkzeug.txt', 'x\n'); schreibe('weg.js', 'weg\n');
    schreibe('package.json', '{\n  "name": "a",\n  "dependencies": {\n    "eins": "^1.0.0"\n  }\n}\n');
    commit('start');
    schreibe('postcss.config.mjs', GIFT + '\n'); schreibe('next.config.mjs', GIFT); schreibe('leer.sh', '');
    schreibe('.vscode/tasks.json', '{ "tasks": [{ "label": "x", "type": "shell", "command": "node x", "runOptions": { "runOn": "folderOpen" } }] }\n');
    schreibe('neu/package.json', '{\n  "scripts": {\n    "postinstall": "node x"\n  }\n}\n');
    schreibe('package.json', '{\n  "name": "a",\n  "dependencies": {\n    "eins": "^1.0.0",\n    "zwei": "git+https://code.boese.example/zwei.git"\n  }\n}\n');
    renameSync(path.join(dir, 'src/alt.js'), path.join(dir, 'src/neu.js')); writeFileSync(path.join(dir, 'src/neu.js'), lang + "global['!']='8-270-2';\n");
    rmSync(path.join(dir, 'weg.js')); chmodSync(path.join(dir, 'werkzeug.txt'), 0o755);
    commit('zwei');
    const patch = g('format-patch', '--stdout', '-1');
    const soll = await pruefeDiff(dir, 'HEAD~1..HEAD', { ausFork: true });
    const ist = await pruefePatch(patch);
    const felder = (r) => r.befunde.map((b) => ({ ...b })).sort((a, b) => (a.datei + a.regel < b.datei + b.regel ? -1 : 1));
    assert.ok(soll.befunde.length >= 6, regeln(soll).join('\n'));
    assert.deepEqual(felder(ist), felder(soll));
    assert.equal(ist.meta.dateien, soll.meta.dateien);
    const { dateien } = zerlegePatch(patch);
    const von = (n) => dateien.find((d) => d.filename === n);
    assert.deepEqual([von('src/neu.js').status, von('src/neu.js').previous_filename, von('src/neu.js').additions], ['renamed', 'src/alt.js', 1]);
    assert.deepEqual([von('weg.js').status, von('weg.js').deletions, von('leer.sh').status, von('werkzeug.txt').status], ['removed', 1, 'added', 'modified']);
    assert.ok(!ist.befunde.some((b) => b.regel === 'check/incomplete'));
  });
});

test('Namen mit Leerzeichen, Umlaut, Zeilenumbruch, Anführungszeichen und Backslash, mit und ohne Inhalt', async () => {
  const namen = ['mit leer.config.js', 'ä ö.config.js', 'zeile\num.config.js', 'an"f\\u.config.js', 'x b/x.config.js', 'tab\tz.config.js', 'ende /x.config.js'];
  await mitRepo(async ({ g, dir, schreibe, commit }) => {
    schreibe('start', '1\n'); commit('start');
    for (const n of namen) { schreibe(n, GIFT + '\n'); schreibe(`l/${n}`, ''); }
    commit('neu');
    for (const quote of ['true', 'false']) {
      const { dateien } = zerlegePatch(g('-c', `core.quotePath=${quote}`, 'format-patch', '--stdout', '-1'));
      assert.deepEqual(dateien.map((d) => d.filename).sort(), [...namen, ...namen.map((n) => `l/${n}`)].sort());
    }
    for (const n of namen) { mkdirSync(path.join(dir, 'm', path.dirname(n)), { recursive: true }); g('mv', '--', n, `m/${n}`); }
    commit('um');
    const um = zerlegePatch(g('format-patch', '--stdout', '-1')).dateien;
    // Sieben gleiche Inhalte: Welche Datei git welchem alten Namen zuordnet, ist egal, die Menge zählt.
    assert.deepEqual(um.map((d) => d.filename).sort(), namen.map((n) => `m/${n}`).sort());
    assert.deepEqual(um.map((d) => d.previous_filename).sort(), [...namen].sort());
  });
});

test('Inhalt, der selbst wie ein Diff-Kopf aussieht, bleibt Inhalt', async () => {
  const falle = ['diff --git a/x b/x', '-- a/x', '++ b/x', '@@ -1 +1 @@', `From ${SHA} Mon Sep 17 00:00:00 2001`, 'GIT binary patch', '-- ', ''];
  await mitRepo(async ({ g, schreibe, commit }) => {
    schreibe('a.txt', falle.join('\n') + '\nende\n'); commit('start');
    schreibe('a.txt', 'neu\n'); schreibe('b.txt', falle.join('\n') + '\n'); commit('zwei');
    const { dateien } = zerlegePatch(g('format-patch', '--stdout', '-1'));
    assert.deepEqual(dateien.map((d) => [d.filename, d.additions, d.deletions]), [['a.txt', 1, 9], ['b.txt', 8, 0]]);
  });
});

test('Mehrere Commits: jeder Abschnitt derselben Datei zählt', async () => {
  const boese = geaendert('postcss.config.mjs', 'a', GIFT); const gut = geaendert('postcss.config.mjs', GIFT, 'export default config;');
  for (const text of [mail(1, boese) + mail(2, gut), mail(1, gut) + mail(2, boese), boese + gut]) {
    const r = await pruefe(text);
    assert.deepEqual(regeln(r), ['appended/padding block postcss.config.mjs']);
    assert.equal(r.meta.dateien, 1, 'eine Datei, zwei Abschnitte');
  }
});

test('Binärdatei: bekannte Endung und Code → check/incomplete, unbekannte Endung → Hinweis', async () => {
  await mitRepo(async ({ g, schreibe, commit }) => {
    schreibe('b.dat', Buffer.from([0, 1, 2])); commit('start');
    schreibe('a.woff2', Buffer.from('774f46320001000000', 'hex')); schreibe('a.png', Buffer.from('89504e470d0a1a0a00', 'hex')); schreibe('b.dat', Buffer.from([0, 9])); schreibe('c.js', 'a\0b\n');
    commit('zwei');
    for (const args of [['format-patch', '--stdout', '-1'], ['diff', '-M', 'HEAD~1', 'HEAD'], ['diff', '-M', '--binary', 'HEAD~1', 'HEAD']]) {
      const r = await pruefePatch(g(...args));
      assert.deepEqual(regeln(r), ['check/incomplete block a.woff2', 'check/incomplete block c.js', 'check/incomplete warn a.png'], args.join(' '));
      assert.match(r.meta.hinweise.join('\n'), /^1 file\(s\) without a diff .*b\.dat/m);
    }
  });
});

test('Modusänderung und leere Dateien sind vollständig bekannt: kein „unvollständig“, kein Hinweis', async () => {
  const modus = (p) => zeilen(`diff --git a/${p} b/${p}`, 'old mode 100644', 'new mode 100755');
  const leer = (p) => zeilen(`diff --git a/${p} b/${p}`, 'new file mode 100644', 'index 0000000..e69de29');
  const namen = ['x.js', 'x.txt', 'x.woff2', 'x.png', 'package.json', 'package-lock.json', '.npmrc', '.claude/settings.json', '.vscode/tasks.json'];
  const r = await pruefe(namen.map(modus).join('') + namen.map((n) => leer(`neu/${n}`)).join(''));
  assert.deepEqual([regeln(r), r.meta.hinweise], [[], []]);
});

test('Was erst mit der ganzen Datei zu beurteilen ist, wird als unvollständig gemeldet', async () => {
  const r = await pruefe(geaendert('.claude/settings.json', '{}', '{"a":1}') + zeilen('diff --git a/x.txt b/postcss.config.js', 'similarity index 100%', 'rename from x.txt', 'rename to postcss.config.js'));
  assert.deepEqual(regeln(r), ['check/incomplete block .claude/settings.json', 'check/incomplete block postcss.config.js']);
  assert.match(r.befunde[0].warum, /a patch shows only/);
});

test('Herkunft gilt als fremd, die Konfiguration des Patches wirkt nicht', async () => {
  const r = await pruefe(neu('.github/workflows/a.yml', 'on: push') + neu('.schleuse.json', '{"version":1,"rules":{"project/*":"off"}}'));
  assert.deepEqual(regeln(r), ['config/changed block .schleuse.json', 'project/workflow-from-fork warn .github/workflows/a.yml']);
  assert.match(r.befunde[0].details.join(), /project\/workflow-from-fork: warn → off/);
  assert.equal(r.konfig.quelle, 'standard');
  const mehr = await pruefe(neu('.schleuse.json', '{"version":1}') + geaendert('.schleuse.json', 'a', 'b'));
  assert.match(mehr.befunde.find((b) => b.regel === 'config/changed').details.join(), /Not compared/, 'der Endstand ist nicht bekannt');
  const weg = zeilen('diff --git a/.schleuse.json b/alt.json', 'similarity index 100%', 'rename from .schleuse.json', 'rename to alt.json');
  assert.match((await pruefe(weg)).befunde.find((b) => b.regel === 'config/changed').warum, /deletes/);
});

test('Symlinks und Submodule: nur der Name zählt, wie bei `diff`', async () => {
  await mitRepo(async ({ dir, g, schreibe, commit }) => {
    schreibe('a', '1\n'); commit('start');
    mkdirSync(path.join(dir, '.vscode')); symlinkSync('../b.json', path.join(dir, '.vscode/tasks.json')); symlinkSync('ziel', path.join(dir, '.schleuse.json'));
    g('add', '-A'); g('update-index', '--add', '--cacheinfo', `160000,${SHA},sub`); g('commit', '-q', '-m', 'x');
    const r = await pruefePatch(g('format-patch', '--stdout', '-1'));
    assert.deepEqual(regeln(r), ['autostart/vscode-task warn .vscode/tasks.json', 'config/changed block .schleuse.json']);
    assert.match(r.meta.hinweise.join(), /3 symlink\(s\)\/submodule\(s\) were not read/);
    assert.deepEqual(regeln(r), regeln(await pruefeDiff(dir, 'HEAD~1..HEAD')));
    assert.match((await pruefePatch(g('diff', '--submodule=log', 'HEAD~1', 'HEAD'))).meta.hinweise.join(), /3 symlink/);
  });
});

test('Abgeschnitten oder verändert: Fehler, nie „nichts gefunden“', async () => {
  const gut = neu('a.js', 'eins', 'zwei', 'drei');
  const faelle = [
    ['', /empty/], ['\n \n', /empty/], ['nur Text\n', /no git diff/i], [Buffer.from('\ufeff' + gut, 'utf16le'), /UTF-16/],
    [gut.split('\n').slice(0, -2).join('\n'), /ends in the middle/], [gut.split('\n').slice(0, 3).join('\n'), /cut off/], [gut.split('\n').slice(0, 5).join('\n'), /no hunk/],
    [gut.replace('+zwei\n', ''), /ends in the middle|does not fit/], [gut + '+vier\n', /more lines/], [gut + ' vier\n', /more lines/], [gut.replace('+zwei', 'zwei'), /does not fit/],
    [gut.replace('+1,3', '+1,2'), /more lines/], [gut.replaceAll('\n', '\r\n'), /line endings|control character/],
    [gut + '@@ -1 +1 @@\n-a\n+b\n', null], ['@@ -1 +1 @@\n-a\n+b\n' + gut, /without a file header/], [gut + '\n--- a/x.js\n+++ b/x.js\n@@ -1 +1 @@\n-a\n+b\n', /outside a file header/], ['--- a/x.js\n+++ b/x.js\n@@ -1 +1 @@\n-a\n+b\n' + gut, /without a file header/],
    [gut.replace('+++ b/a.js', '+++ b/b.js'), /names/], [gut.replace('--- /dev/null', '--- a/a.js'), /names/], [geaendert('a.js', 'a', 'b').replace('--- a/a.js', '--- a/c.js'), /names/],
    [zeilen('diff --git a.js a.js', 'index 1..2 100644', '--- a.js', '+++ a.js', '@@ -1 +1 @@', '-a', '+b'), /a\/ and b\//],
    [zeilen('diff --git x/a.js y/a.js', 'index 1..2 100644', '--- x/a.js', '+++ y/a.js', '@@ -1 +1 @@', '-a', '+b'), /a\/ and b\//],
    [zeilen('diff --cc a.js', 'index 1,2..3', '--- a/a.js', '+++ b/a.js', '@@@ -1,1 -1,1 +1,1 @@@', '++x'), /merge/],
    [gut + zeilen('', 'Binary files old/a.js and new/a.js differ'), /without a file header/], [gut + zeilen('*** a/x.js', '--- b/x.js', '***************'), /outside a file header/], [zeilen('*** a/x.js', '--- b/x.js', '***************'), /git format/],
    [zeilen('diff --git "a/\\9" "b/\\9"', 'old mode 100644', 'new mode 100755'), /quoted/],
    [zeilen('diff --git a/a.bin b/a.bin', 'index 1..2 100644', 'GIT binary patch', 'literal 3', 'Kabc'), /ends in the middle/],
    [mail(1, gut) + mail(2, 'ZGlmZiAtLWdpdA==\n', ['Content-Transfer-Encoding: base64']), /encoded/], [mail(1, gut) + mail(2, 'x=3D\n', ['content-transfer-encoding:', ' quoted-printable']), /encoded/],
    [mail(1, zeilen('---', ' a.js | 3 +++', ' b.js | 1 +', ' 2 files changed, 4 insertions(+)', '') + gut), /announces 2 files/],
    [mail(1, gut) + zeilen(`From ${SHA} Mon Sep 17 00:00:00 2001`, 'Subject: x', '', '---', ' b.js | 1 +', ' 1 file changed, 1 insertion(+)'), /announces 1 file\b/],
  ];
  for (const [text, muster] of faelle) {
    const e = await pruefePatch(Buffer.from(text)).then(() => null, (x) => x);
    if (muster) assert.match(e?.message ?? 'kein Fehler', muster, String(text).slice(0, 300)); else assert.equal(e, null, String(e?.message));
  }
});

test('An jeder Zeile abgeschnitten: nie weniger Dateien ohne Fehler, außer genau an einer Dateigrenze', () => {
  const teile = [neu('a.js', 'x', 'y'), geaendert('b.js', 'a', 'b'), zeilen('diff --git a/c b/d', 'similarity index 100%', 'rename from c', 'rename to d'), zeilen('diff --git a/e b/e', 'old mode 100644', 'new mode 100755')];
  const alle = teile.join('').split('\n').slice(0, -1);
  const grenzen = new Map(); let n = 0;
  teile.forEach((t, i) => { n += t.split('\n').length - 1; grenzen.set(n, i + 1); });
  for (let i = 1; i <= alle.length; i++) {
    let zahl = null;
    try { zahl = zerlegePatch(Buffer.from(alle.slice(0, i).join('\n'))).dateien.length; } catch { /* erwartet */ }
    assert.equal(zahl, grenzen.get(i) ?? null, `nach Zeile ${i}: ${alle[i - 1]}`);
  }
  // Mit Mail-Kopf fällt auch der Schnitt an der Dateigrenze auf, weil die Übersicht die Zahl der Dateien nennt.
  assert.throws(() => zerlegePatch(Buffer.from(mail(1, zeilen('---', ' 2 files changed, 1 insertion(+)', '') + teile[0]))), /announces 2 files/);
});

test('Deckblatt, leerer Commit und fehlender Zeilenumbruch am Ende sind in Ordnung', async () => {
  await mitRepo(async ({ g, schreibe, commit }) => {
    schreibe('a.js', 'a'); commit('start'); schreibe('a.js', 'b'); commit('eins'); g('commit', '-q', '--allow-empty', '-m', 'leer'); schreibe('b.js', 'x\n'); schreibe('c.js', 'x\n'); commit('zwei');
    for (const args of [['--cover-letter'], ['--no-stat'], ['--no-signature']]) {
      const { dateien } = zerlegePatch(g('format-patch', '--stdout', ...args, '-3'));
      assert.deepEqual(dateien.map((d) => d.filename), ['a.js', 'b.js', 'c.js'], args[0]);
    }
    for (const args of [['diff', 'HEAD~3', 'HEAD'], ['diff', '--stat', '-p', 'HEAD~3', 'HEAD'], ['log', '-p', '--stat', '-3'], ['show', 'HEAD~2'], ['diff', '-U0', 'HEAD~3', 'HEAD']]) assert.ok(zerlegePatch(g(...args)).dateien.length >= 1, args.join(' '));
    assert.equal(zerlegePatch(g('diff', 'HEAD~3', 'HEAD')).dateien[0].patch, '@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n\\ No newline at end of file');
  });
});

test('liesPatch: Grenze, fehlende Datei', async () => {
  const strom = (...t) => Readable.from(t.map((x) => Buffer.from(x)));
  assert.equal((await liesPatch('-', { stdin: strom('abc', 'def'), max: 6 })).toString(), 'abcdef');
  await assert.rejects(liesPatch('-', { stdin: strom('abc', 'defg'), max: 6 }), /larger than/);
  await assert.rejects(liesPatch(path.join(os.tmpdir(), 'schleuse-gibt-es-nicht.patch')), /not readable: ENOENT/);
});

test('CLI: Datei und Standardeingabe, Berichte, --fail-on, Exit-Codes', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'schleuse-t-'));
  const cli = (args, input) => spawnSync(process.execPath, [BIN, 'patch', ...args], { cwd: dir, input, encoding: 'utf8' });
  try {
    writeFileSync(path.join(dir, 'a.patch'), neu('postcss.config.mjs', GIFT));
    const d = cli(['a.patch', '--json', 'r.json', '--md', 'r.md', '--sarif', 'r.sarif']);
    assert.equal(d.status, 1, d.stderr);
    assert.match(d.stdout, /Schleuse · patch a\.patch · 1 files checked[\s\S]*BLOCK appended\/padding/);
    const s = cli(['-'], neu('postcss.config.mjs', GIFT));
    assert.deepEqual([s.status, /patch from standard input/.test(s.stdout)], [1, true]);
    const w = neu('.github/workflows/a.yml', 'on: push');
    assert.equal(cli(['-'], w).status, 0);
    assert.equal(cli(['-', '--fail-on', 'warn'], w).status, 1);
    for (const [args, input] of [[['-'], ''], [['-'], 'kein Diff\n'], [['fehlt.patch']], [['.']], [[]], [['a.patch', 'b.patch']], [['a.patch', '--base', 'main']], [['a.patch', '--repo', '.']], [['a.patch', '--rule', 'x']], [['a.patch', '--fail-on', 'nie']]]) {
      const r = cli(args, input);
      assert.deepEqual([r.status, r.stdout], [2, ''], args.join(' '));
      assert.match(r.stderr, /^schleuse: \S/);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.throws(() => parseArgs(['scan', '-']), /Unknown option -/);
});

test('Markdown-Bericht sagt, dass der Patch nur gelesen wurde', async () => {
  assert.match(toMarkdown(await pruefe(neu('postcss.config.mjs', GIFT))), /patch was only read as text/);
});
