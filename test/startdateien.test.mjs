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
