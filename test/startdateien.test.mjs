// Autostart-Regeln für Dev-Container, Workspaces, direnv, Git-Hooks, Build-Wrapper und nativen Build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pruefeDateien } from '../lib/regeln/index.mjs';

/** Diff aus Zeilen mit Vorzeichen (' ', '+', '-'); `ab` ist die erste Zeile. */
const diff = (zeilen, ab = 1) => [`@@ -${ab},9 +${ab},9 @@`, ...zeilen].join('\n');
const eintrag = (filename, zeilen, extra = {}) => ({ filename, status: 'modified', additions: 1, deletions: 0, sha: 'a'.repeat(40), ...(zeilen ? { patch: zeilen.startsWith?.('@@') ? zeilen : diff(zeilen) } : {}), ...extra });
const neu = (filename, text, extra = {}) => eintrag(filename, text.split('\n').map((z) => `+${z}`), { status: 'added', ...extra });
/** Befunde der neuen Regeln; andere Regeln dürfen mitreden. */
async function lauf(regel, dateien, opts = {}) {
  const r = await pruefeDateien([dateien].flat(), opts);
  return r.befunde.filter((b) => b.regel === `autostart/${regel}`);
}
const still = async (regel, faelle, opts) => { for (const [name, d] of Object.entries(faelle)) assert.deepEqual(await lauf(regel, d, opts), [], name); };
/** Jeder Fall ergibt genau einen Befund; Ergebnis: { Name: Befund }. */
async function einer(regel, faelle, stufe = 'warn', opts) {
  const out = {};
  for (const [name, d] of Object.entries(faelle)) {
    const b = await lauf(regel, d, opts);
    assert.deepEqual(b.map((x) => x.stufe), [stufe], name);
    out[name] = b[0];
  }
  return out;
}

const DEV = '.devcontainer/devcontainer.json';

test('devcontainer: neue und geänderte Befehle, mit Zeitpunkt; initializeCommand zuerst', async () => {
  const b = await einer('devcontainer', {
    neu: neu(DEV, '{\n  "postCreateCommand": "npm ci",\n  "initializeCommand": ["node", "platzhalter.js"]\n}'),
    geaendert: eintrag(DEV, [' {', '-  "postStartCommand": "a",', '+  "postStartCommand": "b",', '   "image": "x"']),
    unterordner: neu('.devcontainer/web/devcontainer.json', '{ "onCreateCommand": "a" }'),
    punktdatei: neu('.devcontainer.json', '{ "postAttachCommand": "a" }'),
    objekt: eintrag(DEV, ['   "updateContentCommand": {', '-    "a": "eins"', '+    "a": "zwei"', '   },']),
    argumentWeg: eintrag(DEV, ['   "postCreateCommand": [', '     "x",', '-    "--dry-run",', '     "y"', '   ]']),
    escape: neu(DEV, String.raw`{ "\u0069nitializeCommand": "a" }`),
    hinterKommentar: neu(DEV, '{ /* " */ "initializeCommand": "a" }'),
    wagenruecklauf: neu(DEV, '{ // Kommentar\r "initializeCommand": "a"\r\n}'),
    kommentarVorDemAusschnitt: eintrag(DEV, diff([' alter " Kommentar', '+*/ "initializeCommand": "a",'], 40)),
  });
  assert.match(b.neu.warum, /^initializeCommand runs ON YOUR OWN MACHINE, not in the container/);
  assert.equal(b.neu.zeile, 3);
  assert.deepEqual(b.neu.details, ['initializeCommand (on your own machine, before the container starts): ["node","platzhalter.js"]', 'postCreateCommand (after the container is created): npm ci']);
  assert.match(b.geaendert.warum, /^The dev container runs this by itself/);
  assert.deepEqual(b.geaendert.details, ['postStartCommand (at every start of the container): b']);
});

test('devcontainer: Alltag bleibt still', async () => {
  await still('devcontainer', {
    image: eintrag(DEV, ['-  "image": "a:1",', '+  "image": "a:2",', '   "postCreateCommand": "npm ci"']),
    kommentare: neu(DEV, '{\n  // "postCreateCommand": "yarn install",\n  /* "initializeCommand":\n "x" */\n  "waitFor": "postCreateCommand"\n}'),
    eingerueckt: eintrag(DEV, ['-"postCreateCommand": [ "a", "b" ]', '+  "postCreateCommand": ["a",', '+    "b"]']),
    leer: neu(DEV, '{ "postCreateCommand": "", "onCreateCommand": null, "postStartCommand": [] }'),
    entfernt: eintrag(DEV, [' {', '-  "postCreateCommand": "npm ci",', '   "image": "x"']),
    dateiWeg: eintrag(DEV, ['-{ "postCreateCommand": "npm ci" }'], { status: 'removed' }),
    feature: neu('src/a/devcontainer-feature.json', '{ "postCreateCommand": "a" }'),
    verschoben: eintrag('web/.devcontainer/devcontainer.json', null, { status: 'renamed', previous_filename: DEV, additions: 0, changes: 0 }),
  });
});

const task = (befehl, runOn = 'folderOpen') => ['      {', '        "label": "a",', `        "command": "${befehl}",`, `        "runOptions": { "runOn": "${runOn}" }`, '      }'];

test('code-workspace: Tasks beim Öffnen und freigeschaltete automatische Tasks', async () => {
  const b = await einer('code-workspace', {
    neu: neu('a.code-workspace', ['{ "tasks": { "tasks": [', ...task('node platzhalter.js'), '] } }'].join('\n')),
    befehl: eintrag('sub/a.code-workspace', [...task('a').slice(0, 2).map((z) => ` ${z}`), '-        "command": "a",', '+        "command": "b",', ...task('a').slice(3).map((z) => ` ${z}`)]),
    runOn: eintrag('a.code-workspace', ['-        "runOptions": { "runOn": "default" }', '+        "runOptions": { "runOn": "FolderOpen" }', '       }']),
    einstellung: eintrag('a.code-workspace', ['   "settings": {', '+    "task.allowAutomaticTasks": "on",', '     "a": 1']),
    escape: neu('a.code-workspace', String.raw`{"tasks":{"tasks":[{"command":"a","runOptions":{"run\u004fn":"folder\u004fpen"}}]}}`),
    ohneDiff: eintrag('a.code-workspace', null, { status: 'added' }),
    hineinBenannt: eintrag('a.code-workspace', null, { status: 'renamed', previous_filename: 'docs/beispiel.txt', additions: 0, changes: 0 }),
  });
  assert.deepEqual(b.neu.details, ['Task that runs when the folder is opened: "node platzhalter.js"']);
  assert.deepEqual(b.befehl.details, ['Task that runs when the folder is opened: "b"']);
  assert.match(b.ohneDiff.warum, /no diff to check/);
  assert.match(b.hineinBenannt.warum, /renamed or copied to this name/);
});

test('code-workspace: Alltag bleibt still, auch neben einem Task, der schon da war', async () => {
  const da = task('a').map((z) => ` ${z}`);
  await still('code-workspace', {
    ordner: neu('a.code-workspace', '{ "folders": [{ "path": "." }], "settings": { "editor.tabSize": 2 } }'),
    vonHand: neu('a.code-workspace', `{ "tasks": { "tasks": [\n${task('a', 'default').join('\n')}\n] } }`),
    aus: eintrag('a.code-workspace', ['+    "task.allowAutomaticTasks": "off",']),
    davor: eintrag('a.code-workspace', [...task('neu', 'default').map((z) => `+${z}`), '+      ,', ...da]),
    dahinter: eintrag('a.code-workspace', [...da, '+      ,', ...task('neu', 'default').map((z) => `+${z}`)]),
    andererName: neu('docs/a.code-workspace.md', '"runOn": "folderOpen"'),
  });
});

test('code-workspace: eine präparierte Datei mit sehr vielen Tasks bremst nicht und wird gemeldet', async () => {
  const viele = `{"a":[${'{"command":"a","runOptions":{"runOn":"folderOpen"}},'.repeat(15000)}`;
  const tief = '{"b":{"runOn":"folderOpen"},"c":'.repeat(25000);
  await einer('code-workspace', { viele: neu('a.code-workspace', viele), tief: neu('a.code-workspace', tief) });
});

test('direnv: jede neue oder geänderte .envrc, in jedem Ordner und auch im Scan', async () => {
  const b = await einer('direnv', {
    neu: neu('.envrc', '\nexport A=1'), geaendert: eintrag('api/.envrc', ['-a', '+b']), nurWeg: eintrag('.envrc', [' a', '-b']), ohneDiff: eintrag('.envrc', null, { status: 'added' }),
  });
  assert.match(b.neu.warum, /every time someone enters this folder/);
  assert.equal(b.neu.auszug, 'export A=1');
  await einer('direnv', { scan: neu('.envrc', 'a') }, 'warn', { kontext: { scan: true } });
  await still('direnv', {
    vorlage: neu('.envrc.example', 'a'), anleitung: neu('docs/envrc.md', '.envrc'), weg: eintrag('.envrc', ['-a'], { status: 'removed' }),
    verschoben: eintrag('b/.envrc', null, { status: 'renamed', previous_filename: 'a/.envrc', additions: 0, changes: 0 }),
  });
});

const PC = '.pre-commit-config.yaml';

test('git-hooks: Hook-Ordner und lefthook', async () => {
  const b = await einer('git-hooks', {
    husky: neu('.husky/pre-commit', '#!/bin/sh\nnpm test'),
    unterordner: eintrag('web/.githooks/tools/a.sh', ['-a', '+b']),
    umbenannt: eintrag('.husky/pre-push', null, { status: 'renamed', previous_filename: '.husky/alt', additions: 0, changes: 0 }),
    hervorgeholt: eintrag('.husky/pre-push', null, { status: 'renamed', previous_filename: '.husky/ablage/pre-push', additions: 0, changes: 0 }),
    nurModus: eintrag('.githooks/post-checkout', null, { additions: 0, changes: 0 }),
    lefthook: eintrag('lefthook.yml', [' pre-commit:', '   commands:', '-    a: { run: eins }', '+    a: { run: zwei }']),
    lefthookPunkt: neu('.lefthook-local.toml', '[a]\nrun = "x"'),
  });
  assert.equal(b.husky.auszug, 'npm test');
  assert.match(b.lefthook.auszug, /zwei/);
  const alltag = {
    doku: neu('.husky/README.md', 'a'), ignore: neu('.husky/.gitignore', '_'), kommentar: eintrag('lefthook.yml', ['-# alt', '+# neu', ' a: b']),
    eingerueckt: eintrag('lefthook.yml', ['-run: a', '+  run: a']), andererName: neu('husky/a.js', 'a'),
  };
  await still('git-hooks', alltag);
  await still('git-hooks', { scan: neu('.husky/pre-commit', 'npm test'), scanPc: neu(PC, '- repo: local') }, { kontext: { scan: true } });
});

test('git-hooks: pre-commit meldet neue Quellen und eigene Befehle', async () => {
  const geheim = ['nutzer', 'geheim'].join(':');
  const b = await einer('git-hooks', {
    quelle: eintrag(PC, [' repos:', `+  - repo: https://${geheim}@git.example/a/b.git?x=${geheim}`, '+    rev: v1']),
    getauscht: eintrag(PC, ['-  - repo: https://git.example/a/b', '+  - repo: https://git.example/c/b', '     rev: v1']),
    scp: eintrag(PC, [`+  - repo: ${geheim}@git.example:a/b.git`]),
    lokal: eintrag(PC, ['   - repo: local', '     hooks:', '       - id: a', '-        entry: eins', '+        entry: zwei']),
    lokaleAbhaengigkeit: eintrag(PC, ['   - repo: local', '     hooks:', '       - id: a', "+        additional_dependencies: ['x']"]),
    ueberschrieben: eintrag(PC, ['       - id: a', '+        entry: zwei']),
    folgezeile: eintrag(PC, ['         entry: >-', '-          eins', '+          zwei']),
    klammern: neu(PC, 'repos: [{repo: local, hooks: [{id: a, name: a, entry: b, language: system}]}]'),
    klammerNachFilter: eintrag(PC, ['   - repo: local', '     hooks:', '       - id: a', '         exclude: x', '+      - {id: b, entry: c}']),
    wagenruecklauf: eintrag(PC, ['   - repo: local', '+  # Kommentar\r        entry: zwei']),
  });
  assert.deepEqual(b.quelle.details, ['New source of hooks: https://git.example/a/b']);
  assert.deepEqual(b.scp.details, ['New source of hooks: git.example:a/b.git']);
  assert.ok(!JSON.stringify(b).includes('geheim'));
  assert.deepEqual(b.lokal.details, ['Hook command: entry: zwei']);
  await still('git-hooks', {
    version: eintrag(PC, ['   - repo: https://git.example/a', '-    rev: v1', '+    rev: v2', '     hooks:']),
    hookDazu: eintrag(PC, ['   - repo: https://git.example/a', '     hooks:', '       - id: a', "+        args: ['--fix']", '+      - id: b']),
    eingebaut: eintrag(PC, ['+  - repo: meta', '+    hooks:', '+      - id: check-hooks-apply']),
    schreibweise: eintrag(PC, ['-  - repo: https://git.example/a', '+  - repo: "https://git.example/a.git"']),
    filter: eintrag(PC, ['   - repo: local', '     hooks:', '       - id: a', '         entry: x', '+        exclude: |', '+          (?x)^(a|b)$']),
    kommentar: eintrag(PC, ['   - repo: local', '+    # entry: x']),
  });
});
