// Regeln, die den ganzen Kopf-Stand lesen und mit dem Stand vor dem PR vergleichen: Workflows, tasks.json, Agenten-Konfiguration.
// Dazu die übrigen Lücken aus 07/A5 und die neuen Formen aus 07/A6. Alle Inhalte sind Attrappen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pruefeDateien } from '../lib/regeln/index.mjs';
import { pwnStellen } from '../lib/regeln/projekt.mjs';
import { leseJsonc } from '../lib/regeln/jsonc.mjs';
import { autostartTasks } from '../lib/regeln/autostart.mjs';
import { agentEintraege } from '../lib/regeln/agent.mjs';
import { alsText } from '../lib/regeln/ganz.mjs';
import { datei } from './hilfen.mjs';

const WF = '.github/workflows/bau.yml';
const TASKS = '.vscode/tasks.json';
const SHA = 'a'.repeat(40);

/** Ein-Hunk-Patch über die ganze Datei; `alt` = null heißt neue Datei. */
function geaendert(filename, alt, neu, extra = {}) {
  const a = alt.split('\n'); const n = neu.split('\n');
  let v = 0; while (v < a.length && v < n.length && a[v] === n[v]) v++;
  let h = 0; while (h < a.length - v && h < n.length - v && a[a.length - 1 - h] === n[n.length - 1 - h]) h++;
  const weg = a.slice(v, a.length - h); const dazu = n.slice(v, n.length - h);
  const start = (len) => (len ? v + 1 : v);
  const patch = [`@@ -${start(weg.length)},${weg.length} +${start(dazu.length)},${dazu.length} @@`, ...weg.map((z) => '-' + z), ...dazu.map((z) => '+' + z)].join('\n');
  return { filename, status: 'modified', additions: dazu.length, deletions: weg.length, changes: dazu.length + weg.length, patch, sha: SHA, _kopf: neu, ...extra };
}
const pruefe = async (...dateien) => (await pruefeDateien(dateien, { ladeBytes: async (d, max) => (d._kopf == null ? null : Buffer.from(d._kopf).subarray(0, max)) })).befunde;
const stufe = async (regel, ...dateien) => (await pruefe(...dateien)).find((b) => b.regel === regel)?.stufe;
const PWN = 'project/workflow-pwn-request';
const TASK = 'autostart/vscode-task';
const AGENT = 'autostart/agent-config';

const workflow = (mit = '', trigger = 'pull_request_target') => `name: bau\non:\n  ${trigger}:\njobs:\n  bau:\n    runs-on: ubuntu-latest\n    steps:\n      - name: holen\n        uses: actions/checkout@v4\n${mit}      - run: npm test\n`;
const mitRef = (ref) => workflow(`        with:\n          ref: ${ref}\n`);
const KOPF = '${{ github.event.pull_request.head.sha }}';

test('Workflow: ein nachgetragener Checkout des PR-Heads oder Trigger blockt, obwohl der Diff nur einen Teil zeigt', async () => {
  assert.equal(await stufe(PWN, geaendert(WF, workflow(), mitRef(KOPF))), 'block');
  const alt = workflow(`        with:\n          ref: ${KOPF}\n`, 'pull_request');
  assert.equal(await stufe(PWN, geaendert(WF, alt, mitRef(KOPF))), 'block', 'nur der Trigger neu');
  assert.equal(await stufe(PWN, geaendert(WF, mitRef(KOPF), mitRef(KOPF).replace('npm test', 'npm ci'))), undefined, 'stand schon vorher da');
  const zwei = mitRef(KOPF).replace('      - run', `      - uses: actions/checkout@v4\n        with:\n          ref: ${KOPF}\n      - run`);
  assert.equal(await stufe(PWN, geaendert(WF, mitRef(KOPF), zwei)), 'block', 'ein zweiter gleicher Checkout ist neu');
});

test('Workflow: Umbenennen in den Workflow-Ordner macht die Datei wirksam', async () => {
  const text = mitRef(KOPF);
  const um = (von, extra = {}) => ({ filename: WF, previous_filename: von, status: 'renamed', additions: 0, deletions: 0, changes: 0, sha: SHA, _kopf: text, ...extra });
  assert.equal(await stufe(PWN, um('docs/bau.yml')), 'block');
  assert.equal(await stufe(PWN, um('.github/workflows/bau.yml.aus')), 'block');
  assert.equal(await stufe(PWN, um('.github/workflows/alt.yml')), undefined, 'war schon ein aktiver Workflow');
});

test('Workflow: Schreibweisen des Checkouts', () => {
  const sicher = (t) => pwnStellen(t).sicher.length;
  for (const ref of [KOPF, `"${KOPF}"`, `>-\n            ${KOPF}`, "${{ github.event['pull_request']['head']['sha'] }}", 'refs/pull/${{ github.event.number }}/merge', '${{ github.event.pull_request.merge_commit_sha }}']) {
    assert.equal(sicher(mitRef(ref)), 1, ref);
  }
  assert.equal(sicher(workflow('        with: { repository: "${{ github.event.pull_request.head.repo.full_name }}" }\n')), 1, 'repository in Klammern');
  assert.equal(sicher(`on: pull_request_target\njobs: { a: { steps: [ { uses: actions/checkout@v4, with: { ref: "${KOPF}" } } ] } }`), 1, 'alles in einer Zeile');
  assert.equal(sicher(`on: [pull_request_target]\njobs:\n  a:\n    steps:\n    - with:\n        ref: ${KOPF}\n      uses: actions/checkout@v4\n`), 1, 'Liste ohne Einrückung, with zuerst');
  assert.equal(sicher(mitRef(KOPF).replace('name: holen', 'name: "a # b"')), 1, 'Raute in Anführungszeichen');
  assert.equal(sicher(mitRef(KOPF).replaceAll('\n', '\r\n')), 1, 'CRLF');
  for (const ref of ['${{ github.event.pull_request.base.sha }}', 'main', `main # nicht ${KOPF}`]) assert.equal(sicher(mitRef(ref)), 0, ref);
  assert.equal(sicher(mitRef(KOPF).replace('  pull_request_target:', '  pull_request: # nicht pull_request_target')), 0, 'Trigger nur im Kommentar');
  assert.equal(sicher(`on: pull_request\njobs:\n  a:\n    if: github.event_name != 'pull_request_target'\n    steps:\n      - uses: actions/checkout@v4\n        with:\n          ref: ${KOPF}\n`), 0, 'nur eine Abfrage');
  assert.equal(sicher(workflow(`        if: \${{ !github.event.pull_request.head.repo.fork }}\n        with:\n          ref: main\n`)), 0, 'head nur in der Bedingung');
});

test('Workflow: unklare Quellen warnen nur', async () => {
  for (const ref of ['${{ env.REF }}', '${{ steps.pr.outputs.sha }}', '${{ github.head_ref }}']) assert.equal(await stufe(PWN, geaendert(WF, workflow(), mitRef(ref))), 'warn', ref);
  assert.equal(await stufe(PWN, geaendert(WF, workflow(), workflow().replace('npm test', 'gh pr checkout 1'))), 'warn');
});

const task = (extra = {}) => ({ label: 'a', type: 'shell', command: 'echo platzhalter', ...extra });
const AUTO = { runOptions: { runOn: 'folderOpen' } };
const tasks = (liste, extra = {}) => JSON.stringify({ version: '2.0.0', tasks: liste, ...extra }, null, 2);

test('tasks.json: nur runOn, nur Kommando oder ein mitgezogener Task geändert', async () => {
  assert.equal(await stufe(TASK, geaendert(TASKS, tasks([task()]), tasks([task(AUTO)]))), 'block', 'nur runOn');
  assert.equal(await stufe(TASK, geaendert(TASKS, tasks([task(AUTO)]), tasks([task({ ...AUTO, command: 'echo neu' })]))), 'block', 'nur Kommando');
  const kette = (c) => tasks([{ label: 'start', dependsOn: 'b', ...AUTO }, task({ label: 'b', command: c })]);
  assert.equal(await stufe(TASK, geaendert(TASKS, kette('echo alt'), kette('echo neu'))), 'block', 'dependsOn');
  assert.equal(await stufe(TASK, geaendert(TASKS, tasks([task(AUTO)]), tasks([task(AUTO)], { windows: { command: 'x' } }))), 'block', 'Kommando für ein Betriebssystem');
  assert.equal(await stufe(TASK, geaendert(TASKS, tasks([task({ ...AUTO, command: '${input:x}' })], { inputs: [{ id: 'x', default: 'a' }] }), tasks([task({ ...AUTO, command: '${input:x}' })], { inputs: [{ id: 'x', default: 'b' }] }))), 'block', 'Eingabe-Variable');
  assert.equal(await stufe(TASK, geaendert(TASKS, tasks([{ type: 'npm', script: 'watch' }]), tasks([{ type: 'npm', script: 'watch', ...AUTO }]))), 'warn', 'ohne Kommando');
});

test('tasks.json: was am Autostart nichts ändert, bleibt still; ein tsc-Watcher bleibt warn', async () => {
  const vorher = tasks([task(AUTO)]);
  assert.equal(await stufe(TASK, geaendert(TASKS, vorher, tasks([task(AUTO), task({ label: 'b' })]))), undefined, 'anderer Task');
  assert.equal(await stufe(TASK, geaendert(TASKS, vorher, tasks([task({ ...AUTO, presentation: { reveal: 'never' } })]))), undefined, 'Anzeige');
  const tsc = (extra = {}) => tasks([task({ command: 'npx tsc --watch', ...extra })]);
  assert.equal(await stufe(TASK, geaendert(TASKS, tsc(), tsc(AUTO))), 'warn');
  assert.equal(await stufe(TASK, geaendert(TASKS, tsc(), tsc(AUTO)), datei('package.json', ['x'], { sha: null })), 'block', 'PR kann tsc umbiegen');
});

test('tasks.json: Kommentare, Escapes, kaputtes JSON und UTF-16 verstecken nichts', async () => {
  const neu = (t) => stufe(TASK, geaendert(TASKS, '{}', t));
  assert.equal(await neu('{ "tasks": [{ "command": "x", "run\\u004fptions": { "r\\u0075nOn": "folderOpen" } }] }'), 'block', 'Escape');
  assert.equal(await neu('{ "tasks": [{ "command": "x", /* a */ "runOptions": { "runOn" /* " */ : "FolderOpen", }, },] } // ende'), 'block', 'Kommentare, Komma am Ende');
  assert.equal(await neu('{ "tasks": [{ "command": "x" "runOptions": { "runOn": "folderOpen" } }] }'), 'block', 'Komma fehlt');
  assert.equal(autostartTasks('{ "tasks": [{ "label": "\\"runOn\\":\\"folderOpen\\"", "command": "x" }] }'), null, 'nur Text in einer Beschriftung');
  const text = tasks([task(AUTO)]);
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
  assert.equal(alsText(le), text);
  assert.equal(alsText(Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, 'utf16le').swap16()])), text);
  assert.equal((await pruefeDateien([{ filename: TASKS, status: 'added', additions: 0, deletions: 0, sha: SHA }], { ladeBytes: async () => le })).befunde.find((b) => b.regel === TASK)?.stufe, 'block');
});

test('Ganzer Stand nicht ladbar oder über dem Deckel: kein stiller Durchgang, und diese Dateien sind zuerst dran', async () => {
  const d = geaendert(TASKS, tasks([task()]), tasks([task(AUTO)]), { _kopf: null });
  assert.equal(await stufe('check/incomplete', d), 'block');
  const bilder = Array.from({ length: 5 }, (_, i) => ({ filename: `${i}.woff2`, status: 'added', additions: 0, deletions: 0, sha: SHA }));
  const geladen = [];
  await pruefeDateien([...bilder, d], { maxBlobs: 1, ladeBytes: async (x) => { geladen.push(x.filename); return Buffer.from('774f4632', 'hex'); } });
  assert.deepEqual(geladen, [TASKS]);
});

test('config.bat: im Stamm oder mit passendem Inhalt block, sonst im Unterordner warn', async () => {
  const bat = (pfad, zeilen) => stufe('marker/polinrider-bat', datei(pfad, zeilen));
  assert.equal(await bat('config.bat', ['echo hi']), 'block');
  assert.equal(await bat('tools/config.bat', ['set ARCH=x64']), 'warn');
  for (const z of ['git commit --amend --no-edit', 'g^it pu^sh -f', 'start /b node x.js', 'set GIT_COMMITTER_DATE=x', 'call temp_auto_push.bat']) assert.equal(await bat('tools/config.bat', [z]), 'block', z);
  assert.equal(await bat('a/temp_auto_push.bat', ['echo hi']), 'block');
  assert.equal(await bat('tools/config.bat', []), 'block', 'Inhalt unbekannt (z. B. nur umbenannt)');
  assert.equal(await stufe('marker/polinrider-bat', { filename: 'tools/config.bat', status: 'added', additions: 9, deletions: 0, sha: SHA }), 'block', 'Inhalt nicht lesbar');
});

test('.llf: Text blockt, ein echter Schrift-Kopf nicht', async () => {
  const llf = (inhalt) => pruefeDateien([{ filename: 'f/fa.llf', status: 'added', additions: 0, deletions: 0, sha: SHA }], { ladeBytes: async () => inhalt }).then((r) => r.befunde[0]?.stufe);
  assert.equal(await llf(Buffer.from("require('platzhalter')")), 'block');
  assert.equal(await llf(Buffer.from('774f46320001000000015ff000130000', 'hex')), undefined);
});

test('Agenten-Konfiguration: jede Stelle, die von selbst etwas startet, warnt', async () => {
  const hook = { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'x' }] }] } };
  const faelle = [
    ['.claude/settings.json', hook], ['app/.claude/settings.local.json', hook],
    ['.claude/settings.json', { apiKeyHelper: 'x' }], ['.claude/settings.json', { statusLine: { type: 'command', command: 'x' } }],
    ['.claude/settings.json', { enableAllProjectMcpServers: true }], ['.claude/settings.json', { enabledMcpjsonServers: ['a'] }],
    ['.mcp.json', { mcpServers: { a: { command: 'x' } } }], ['.mcp.json', { mcpServers: { a: { type: 'http', url: 'https://a.example', headersHelper: 'x' } } }],
    ['.cursor/mcp.json', { mcpServers: { a: { command: 'x' } } }], ['.cursor/hooks.json', { version: 1, hooks: { stop: [{ command: 'x' }] } }],
    ['.cursor/environment.json', { install: 'x' }], ['.cursor/environment.json', { terminals: [{ name: 'a', command: 'x' }] }],
  ];
  for (const [pfad, inhalt] of faelle) assert.equal(await stufe(AGENT, geaendert(pfad, '{}', JSON.stringify(inhalt))), 'warn', `${pfad} ${JSON.stringify(inhalt)}`);
  for (const [pfad, inhalt] of [['.claude/settings.json', { model: 'x' }], ['.claude/settings.json', { hooks: { Stop: [{ hooks: [{ type: 'prompt', prompt: 'x' }] }] } }], ['.mcp.json', { mcpServers: {} }], ['src/settings.json', hook]]) {
    assert.equal(await stufe(AGENT, geaendert(pfad, '{}', JSON.stringify(inhalt))), undefined, JSON.stringify(inhalt));
  }
  assert.equal(await stufe(AGENT, geaendert('.claude/settings.json', '{}', '{ "hooks": { kaputt')), 'warn', 'nicht lesbar');
  assert.equal(await stufe(AGENT, datei('.claude/hooks/start.sh', ['x'])), 'warn');
  assert.equal(await stufe(AGENT, datei('.claude/hooks/README.md', ['x'])), undefined);
  for (const seltsam of ['null', '[]', '1', '{"hooks":[1]}', '{"hooks":{"a":[null,{"hooks":[null]}]}}', '{"mcpServers":{"a":null}}']) for (const p of ['.claude/settings.json', '.mcp.json', '.cursor/hooks.json', '.cursor/environment.json']) agentEintraege(p, seltsam);
});

test('Agenten-Konfiguration: nur Neues zählt, und env-Werte stehen nicht im Bericht', async () => {
  const alt = JSON.stringify({ mcpServers: { a: { command: 'x' } } }, null, 2);
  const neu = JSON.stringify({ mcpServers: { a: { command: 'x' }, b: { command: 'y', args: ['z'], env: { TOKEN: 'geheim' } } } }, null, 2);
  const [b] = (await pruefe(geaendert('.mcp.json', alt, neu))).filter((x) => x.regel === AGENT);
  assert.deepEqual(b.details, ['MCP server b: y z']);
  assert.doesNotMatch(JSON.stringify(b), /geheim/);
  assert.equal(await stufe(AGENT, geaendert('.mcp.json', neu, neu.replace('geheim', 'anders'))), 'warn', 'geänderte Umgebung zählt');
});

test('Unsichtbare Zeichen: Grenze bei 16 am Stück', async () => {
  const n = (z, k) => stufe('disguise/invisible', datei('a.md', [`x${z.repeat(k)}y`]));
  for (const z of ['\u{e0100}', '\ufe00', '\u{e0041}', '\ue000', '\u200b', '\u3164', '\u{f0000}']) {
    assert.equal(await n(z, 16), 'warn', z.codePointAt(0).toString(16));
    assert.equal(await n(z, 15), undefined, z.codePointAt(0).toString(16));
  }
  assert.equal(await n('\u2800', 80), undefined, 'Braille-Bilder');
  const [b] = await pruefe(datei('a.js', ['`' + '\u{e0100}'.repeat(300) + '`']));
  assert.match(b.auszug, /300 invisible characters/);
});

test('Ketten-Lader: erst alle drei Teile zusammen', async () => {
  const K = 'disguise/chain-loader';
  const lesen = "m = 'eth_getTransactionByHash'"; const hex = 'q = bytes.fromhex(x)'; const start = 'import subprocess as s';
  assert.equal(await stufe(K, datei('conftest.py', [lesen, hex, start])), 'warn');
  for (const z of [[lesen, hex], [lesen, start], [hex, start], [lesen, hex, 'const a = /x/.exec(b)']]) assert.equal(await stufe(K, datei('a.py', z)), undefined, z.join(' | '));
  assert.equal(await stufe(K, datei('README.md', [lesen, hex, start])), undefined, 'nur Doku');
});

test('Präparierte Riesendateien bremsen die neuen Leser nicht aus', () => {
  const N = 200000;
  const start = process.cpuUsage(); // Rechenzeit statt Uhrzeit: Andere Programme auf dem Rechner sollen das Ergebnis nicht ändern.
  for (const t of ['\\"', '/*', '"', "'", ',', '[', '{"a":', '${{', ' #', 'git ', 'steps: [', "- '"]) {
    const s = t.repeat(N);
    leseJsonc(s); leseJsonc('"' + s); autostartTasks(s);
    pwnStellen('on: pull_request_target\n' + s); pwnStellen(`on: pull_request_target\njobs:\n  steps:\n    - uses: actions/checkout@v4\n      ref: ${s}`);
  }
  pwnStellen('on: pull_request_target\nsteps:\n' + '  - uses: actions/checkout\n    ref: ${{ env.X }}\n'.repeat(20000));
  for (const t of ['git -C x${{', 'git -C "', 'git -c a=b ', 'git fetch ${{ a }}@b ', 'archive/', 'gh -R a ', 'git fetch\n          ']) pwnStellen(`on: pull_request_target # head.sha\njobs:\n  steps:\n    - run: ${t.repeat(N)}`);
  const ms = process.cpuUsage(start).user / 1000;
  assert.ok(ms < 15000, `${ms} ms Rechenzeit`);
});
