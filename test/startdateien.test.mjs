// Autostart-Regeln für Dev-Container, Workspaces, direnv, Git-Hooks, Build-Wrapper und nativen Build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pruefeDateien } from '../lib/regeln/index.mjs';
import { ladeKonfig } from '../lib/konfig/schema.mjs';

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
  assert.match(b.hineinBenannt.warum, /moved, renamed or copied to this place/);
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
    neu: neu('.envrc', '\nexport A=geheim\nnode platzhalter.js'), geaendert: eintrag('api/.envrc', ['-a', '+b']), nurWeg: eintrag('.envrc', [' a', '-b']), ohneDiff: eintrag('.envrc', null, { status: 'added' }),
  });
  assert.match(b.neu.warum, /every time someone enters this folder/);
  assert.equal(b.neu.auszug, 'node platzhalter.js');
  await einer('direnv', { scan: neu('.envrc', 'a') }, 'warn', { kontext: { scan: true } });
  await still('direnv', {
    vorlage: neu('.envrc.example', 'a'), anleitung: neu('docs/envrc.md', '.envrc'), weg: eintrag('.envrc', ['-a'], { status: 'removed' }),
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

const GRADLE = 'gradle/wrapper/gradle-wrapper.properties';
const MAVEN = '.mvn/wrapper/maven-wrapper.properties';
const url = (host, v = '8.9', k = 'distributionUrl') => `${k}=https\\://${host}/distributions/gradle-${v}-bin.zip`;

test('build-wrapper: anderer Host, entfernte Prüfsumme, geänderte jar', async () => {
  const geheim = ['nutzer', 'geheim'].join(':');
  const b = await einer('build-wrapper', {
    host: eintrag(GRADLE, [`-${url('a.example')}`, `+${url(`${geheim}@b.example`)}`]),
    summe: eintrag(GRADLE, [` ${url('a.example')}`, '-distributionSha256Sum=aa']),
    summeKommentar: eintrag(GRADLE, ['-distributionSha256Sum=aa', '+#distributionSha256Sum=aa']),
    summeLeer: eintrag(GRADLE, ['-distributionSha256Sum=aa', '+distributionSha256Sum=']),
    ohneTls: eintrag(GRADLE, ['-distributionUrl=https://a.example/x.zip', '+distributionUrl=http://a.example/x.zip']),
    besitzer: eintrag(MAVEN, ['-wrapperUrl=https://github.com/platzhalter-eins/b/x.jar', '+wrapperUrl=https://github.com/platzhalter-zwei/b/x.jar']),
    neueDatei: neu(`sub/${GRADLE}`, url('a.example')),
    keineAdresse: eintrag(GRADLE, [`-${url('a.example')}`, '+distributionUrl=x.zip']),
    escape: eintrag(GRADLE, [`-${url('a.example')}`, String.raw`+distribution\u0055rl : https://b.example/x.zip`]),
    fortsetzung: eintrag(GRADLE, [`-${url('a.example')}`, '+distributionUrl=https://\\', '+  b.example/x.zip']),
    letzterGilt: eintrag(GRADLE, [` ${url('a.example')}`, `+${url('b.example')}`]),
    wagenruecklauf: eintrag(GRADLE, [`-${url('a.example')}`, `+#\r${url('b.example')}`]),
    jar: eintrag('gradle/wrapper/gradle-wrapper.jar', null, { additions: 0 }),
    jarNeu: eintrag('.mvn/wrapper/maven-wrapper.jar', null, { status: 'added' }),
    ohneDiff: eintrag(GRADLE, null),
  });
  assert.deepEqual(b.host.details, ['distributionUrl: now from b.example, before from a.example']);
  assert.ok(!JSON.stringify(b).includes('geheim'));
  assert.deepEqual(b.summe.details, ['distributionSha256Sum: the checksum was removed']);
  assert.match(b.jar.warum, /wrapper jar/);
});

test('build-wrapper: Alltag bleibt still', async () => {
  const alltag = {
    update: eintrag(GRADLE, [`-${url('a.example')}`, '-distributionSha256Sum=aa', `+${url('a.example', '8.10')}`, '+distributionSha256Sum=bb']),
    summeDazu: eintrag(GRADLE, [` ${url('a.example')}`, '+distributionSha256Sum=aa']),
    option: eintrag(MAVEN, ['+networkTimeout=1']),
    offiziell: neu(GRADLE, url('services.gradle.org')),
    masken: eintrag(GRADLE, [`-${url('a.example')}`, `+${url('a.example').replace('\\', '')}`]),
    andereDatei: neu('gradle.properties', url('a.example')),
  };
  await still('build-wrapper', alltag);
  await still('build-wrapper', { scan: neu(GRADLE, url('a.example')), jar: eintrag('gradle/wrapper/gradle-wrapper.jar', null, { status: 'added' }) }, { kontext: { scan: true } });
});

test('native-build: nur neu hinzugefügte binding.gyp und build.rs, als info', async () => {
  const b = await einer('native-build', {
    gyp: neu('binding.gyp', '{}'), gypTief: neu('packages/a/binding.gyp', '{}'), rust: neu('crates/a/build.rs', 'fn main() {}'),
    umbenannt: eintrag('build.rs', null, { status: 'renamed', previous_filename: 'docs/beispiel.rs', additions: 0, changes: 0 }),
  }, 'info');
  assert.match(b.gyp.warum, /node-gyp/); assert.match(b.rust.warum, /Cargo/);
  await still('native-build', {
    geaendert: eintrag('binding.gyp', ['-a', '+b']), rustGeaendert: eintrag('build.rs', ['-a', '+b']), modul: neu('src/build.rs', 'a'), andererName: neu('prebuild.rs', 'a'),
    weg: eintrag('build.rs', ['-a'], { status: 'removed' }),
  });
  await still('native-build', { scan: neu('build.rs', 'a') }, { kontext: { scan: true } });
});

test('Die neuen Regeln lassen sich in .schleuse.json einstellen, und keine ist geschützt', () => {
  for (const r of ['devcontainer', 'code-workspace', 'direnv', 'git-hooks', 'build-wrapper', 'native-build']) {
    assert.equal(ladeKonfig(JSON.stringify({ version: 1, rules: { [`autostart/${r}`]: 'off' } })).konfig?.regeln[`autostart/${r}`], 'off', r);
  }
});

// ---------- Funde aus dem Review ----------

const umbenannt = (filename, previous_filename, extra = {}) => eintrag(filename, null, { status: 'renamed', previous_filename, additions: 0, changes: 0, ...extra });

test('An einen neuen Ort verschoben oder kopiert: immer ein Befund, auch bei gleichem Namen', async () => {
  await einer('devcontainer', { a: umbenannt(DEV, 'docs/beispiel/devcontainer.json') });
  await einer('direnv', { a: umbenannt('.envrc', 'docs/beispiel/.envrc'), kopie: umbenannt('.envrc', 'docs/.envrc', { status: 'copied' }) });
  await einer('git-hooks', { a: umbenannt('.husky/pre-commit', 'vorlagen/app/.husky/pre-commit') });
  await einer('build-wrapper', { jar: umbenannt('app/gradle/wrapper/gradle-wrapper.jar', 'gradle/wrapper/gradle-wrapper.jar') });
  await einer('native-build', { a: umbenannt('binding.gyp', 'docs/binding.gyp') }, 'info');
});

test('Symlinks mit so einem Namen werden gemeldet, im Scan nur, wo die Regel dort gilt', async () => {
  const ungelesen = ['.envrc', '.husky/pre-commit', DEV, 'binding.gyp', 'anderer-link'].map((filename) => ({ filename }));
  const namen = async (kontext) => (await pruefeDateien([], { kontext: { ungelesen, ...kontext } })).befunde.map((b) => `${b.regel} ${b.stufe}`).sort();
  assert.deepEqual(await namen({}), ['autostart/devcontainer warn', 'autostart/direnv warn', 'autostart/git-hooks warn', 'autostart/native-build info']);
  assert.deepEqual(await namen({ scan: true }), ['autostart/devcontainer warn', 'autostart/direnv warn']);
});

test('Zugangsdaten stehen in keinem Befund', async () => {
  const geheim = ['nutzer', 'GEHEIM'].join(':');
  const u = `https://${geheim}@git.example/a`;
  const dateien = [
    neu(PC, `repos: [{repo: "${u}", rev: v1, hooks: [{id: a, entry: b}]}]`), eintrag(`a/${PC}`, [' - repo: local', `+   additional_dependencies: ["git+${u}"]`]),
    neu('lefthook.yml', `remotes:\n  - git_url: ${u}`), neu(DEV, `{"postCreateCommand": "API_KEY=GEHEIM curl ${u}"}`), neu('.envrc', `export API_TOKEN=GEHEIM\ncurl ${u}`),
    neu('.husky/pre-push', `curl ${u}`), neu('a.code-workspace', `{"tasks":[{"command":"curl ${u}","runOptions":{"runOn":"folderOpen"}}]}`),
  ];
  const { befunde } = await pruefeDateien(dateien);
  assert.ok(befunde.length >= dateien.length);
  assert.doesNotMatch(JSON.stringify(befunde), /GEHEIM/);
});

test('devcontainer: ein Kommentar, der vor dem Ausschnitt beginnt, verdeckt keinen wieder eingeschalteten Befehl', async () => {
  await einer('devcontainer', { a: eintrag(DEV, diff([' alt', '+*/', ' "initializeCommand": "node platzhalter.js",', '+/*', ' alt'], 40)) });
});

test('code-workspace: Task nur zum Teil im Ausschnitt, Anzeige-Felder, alle Kommandos', async () => {
  const b = await einer('code-workspace', {
    teil: eintrag('a.code-workspace', diff(['   "runOn": "folderOpen"', ' },', ' "type": "shell",', '-"command": "a"', '+"command": "b"', ' }'], 20)),
    jeSystem: neu('a.code-workspace', '{"tasks":[{"windows":{"command":"npm test"},"command":"node","args":["platzhalter.js"],"runOptions":{"runOn":"folderOpen"}}]}'),
  });
  assert.deepEqual(b.jeSystem.details, ['Task that runs when the folder is opened: "npm test" "node" ["platzhalter.js"]']);
  await still('code-workspace', { anzeige: eintrag('a.code-workspace', [' {', '-  "label": "a",', '+  "label": "b", "presentation": { "reveal": "silent" },', '   "command": "x",', '   "runOptions": { "runOn": "folderOpen" }', ' }']) });
});

test('pre-commit: andere Schreibweisen, und Felder der ganzen Datei sind keine Hooks', async () => {
  await einer('git-hooks', {
    doppelpunkt: eintrag(PC, ['   - repo: local', '-        entry: a', '+        entry: node platzhalter.js # siehe:']),
    naechsteZeile: eintrag(PC, ['+  - repo:', '+      https://git.example/a']),
    mitKommentar: eintrag(PC, ['+  - repo: # x', '+      https://git.example/a']),
    klammernMehrzeilig: eintrag(PC, [' {', '+  rev: v1, repo: https://git.example/a,']),
    escape: eintrag(PC, [String.raw`+  - "re\u0070o": https://git.example/a`]),
    fragezeichen: eintrag(PC, ['+  - ? repo', '+    : https://git.example/a']),
    anker: eintrag(PC, ['-x: &q eins', '+x: &q zwei']),
  });
  await still('git-hooks', {
    ci: eintrag(PC, ['   - repo: local', '     hooks:', '       - id: a', '         entry: x', '+ci:', '+  autofix_prs: false', '+fail_fast: true']),
    jsonKommentar: eintrag('lefthook.jsonc', ['+// nur ein Kommentar']),
  });
});

test('build-wrapper: viele Besitzer unter einem Host, Zeilenenden, Leerzeichen, Prüfsumme', async () => {
  const central = (p) => `distributionUrl=https\\://repo.maven.apache.org/maven2/${p}/1/x-1.zip`;
  const maven = 'org/apache/maven/apache-maven';
  await einer('build-wrapper', {
    central: eintrag(MAVEN, [`-${central(maven)}`, `+${central('platzhalter/fremd/x')}`]),
    centralNeu: neu(MAVEN, central('platzhalter/fremd/x')),
    centralStattGradle: eintrag(GRADLE, [`-${url('services.gradle.org')}`, `+${central('platzhalter/fremd/x')}`]),
    speicher: eintrag(GRADLE, ['-distributionUrl=https://storage.googleapis.com/platzhalter-eins/x', '+distributionUrl=https://storage.googleapis.com/platzhalter-zwei/x']),
    crlf: neu(GRADLE, 'distributionUrl=https\\://services.gradle.org\\\r\n.fremd.example/x.zip\r'),
    nbsp: neu(GRADLE, `${url('fremd.example')}\n\u00a0${url('services.gradle.org')}`),
    zeilenweise: neu(MAVEN, `${central(maven)}\nx=\\\ndistributionUrl=https://fremd.example/x.zip`),
    summeGetauscht: eintrag(GRADLE, [` ${url('a.example')}`, '-distributionSha256Sum=aa', '+distributionSha256Sum=bb']),
  });
  await still('build-wrapper', {
    tls: eintrag(GRADLE, ['-distributionUrl=http://a.example/x.zip', '+distributionUrl=https://a.example/x.zip']),
    offiziell: eintrag(GRADLE, [`-${url('a.example')}`, `+${url('services.gradle.org')}`]),
    centralUpdate: eintrag(MAVEN, [`-${central(maven)}`, `+${central(maven).replace('/1/', '/2/')}`]),
  });
  await still('native-build', { tief: neu('crates/a/src/cli/build.rs', 'a'), test: neu('tests/build.rs', 'a') });
});

test('Viele ineinander offene Tasks vor sehr vielen Werten: gemeldet, ohne alles mehrfach zu lesen', async () => {
  await einer('code-workspace', { a: neu('a.code-workspace', '{"b":{"runOn":"folderOpen"},"c":'.repeat(49) + `[${'1,'.repeat(400000)}`) });
});
