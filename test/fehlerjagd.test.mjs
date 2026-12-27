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
import { datei, fuellung, pseudoBlob } from './hilfen.mjs';
import { aenderung, npmLock, reg, integ } from './lieferkette-hilfen.mjs';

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

test('.npmrc: ein einzelnes CR beendet für npm die Zeile, also auch den Kommentar davor', async () => {
  const d = { ...ohneDiff('.npmrc'), additions: 1, patch: '@@ -0,0 +1 @@\n+; Kommentar\rregistry=https://pakete.boese.example/' };
  assert.equal(finde(await pruefeDateien([d]), REG)?.stufe, 'block');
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

// ---------------------------------------------------------------- Lockfile: doppelte und nachgetragene Felder

const QUELLE = 'supply-chain/source-changed';
const BOESE = 'https://pakete.boese.example/kern-lib.tgz';
const manifestDazu = aenderung('package.json', '{\n  "name": "a"\n}', '{\n  "name": "b"\n}');

test('Lockfile: ein doppeltes resolved/integrity versteckt den Quellenwechsel nicht (es gilt der letzte Wert)', async () => {
  const alt = npmLock({ 'node_modules/kern-lib': { version: '1.2.0', resolved: reg('kern-lib', '1.2.0'), integrity: integ('A') } });
  const zeile = (feld, wert) => `      "${feld}": "${wert}"`;
  const original = zeile('integrity', integ('A'));
  assert.ok(alt.includes(original));
  const hinten = alt.replace(original, `${original},\n${zeile('resolved', BOESE)},\n${zeile('integrity', integ('B'))}`);
  assert.equal(JSON.parse(hinten).packages['node_modules/kern-lib'].resolved, BOESE);
  const r = await pruefeDateien([aenderung('package-lock.json', alt, hinten), manifestDazu]);
  const b = finde(r, QUELLE);
  assert.equal(b?.stufe, 'block');
  assert.match(b.details.join(' '), /npm registry → pakete\.boese\.example/);
  assert.match(b.details.join(' '), /resolved, integrity listed twice/);
  // Steht die fremde Zeile vor der echten, gilt zwar der alte Wert, doppelt bleibt aber doppelt.
  const vorn = alt.replace(zeile('resolved', reg('kern-lib', '1.2.0')), `${zeile('resolved', BOESE)},\n${zeile('resolved', reg('kern-lib', '1.2.0'))}`);
  assert.equal(finde(await pruefeDateien([aenderung('package-lock.json', alt, vorn), manifestDazu]), QUELLE)?.stufe, 'block');
  // War das Feld schon vor dem PR doppelt und ändert sich etwas anderes, ist das nicht Sache dieses PRs.
  const nurDev = hinten.replace(zeile('integrity', integ('B')), `${zeile('integrity', integ('B'))},\n      "dev": true`);
  assert.equal(finde(await pruefeDateien([aenderung('package-lock.json', hinten, nurDev), manifestDazu]), QUELLE), undefined);
});

test('package-lock.json: ungewohnte Schreibweise versteckt ein zweites resolved nicht', async () => {
  const alt = npmLock({ 'node_modules/kern-lib': { version: '1.2.0', resolved: reg('kern-lib', '1.2.0'), integrity: integ('A') }, 'node_modules/zwei': { version: '1.0.0', resolved: reg('zwei', '1.0.0'), integrity: integ('C') } });
  const original = `      "integrity": "${integ('A')}"`;
  const pruefe = async (dazu) => {
    const neu = alt.replace(original, `${original},\n${dazu}`);
    assert.equal(JSON.parse(neu).packages['node_modules/kern-lib'].resolved, BOESE, 'npm sieht die fremde Adresse');
    return pruefeDateien([aenderung('package-lock.json', alt, neu), manifestDazu]);
  };
  for (const dazu of [`      "\\u0072esolved": "${BOESE}"`, `      "resolved": "${BOESE}", "integrity": "${integ('B')}"`]) {
    assert.equal(finde(await pruefe(dazu), QUELLE)?.stufe, 'block', dazu);
  }
  // Nicht sicher zuzuordnen: nicht raten, aber melden.
  for (const dazu of [`        "resolved": "${BOESE}"`, `  "resolved": "${BOESE}"`, `      "resolved":\n      "${BOESE}"`, `      "resolved": "${BOESE}", "engines": {\n      }`]) {
    assert.equal(finde(await pruefe(dazu), 'check/incomplete')?.stufe, 'warn', dazu);
  }
});

test('yarn.lock: ein doppeltes resolved wird ebenso gemeldet', async () => {
  const y = (mehr) => `# yarn lockfile v1\n\n\nkern-lib@^1.2.0:\n  version "1.2.0"\n  resolved "${reg('kern-lib', '1.2.0')}"\n${mehr}  integrity ${integ('A')}\n`;
  const r = await pruefeDateien([aenderung('yarn.lock', y(''), y(`  resolved "${BOESE}"\n`)), manifestDazu]);
  assert.equal(finde(r, QUELLE)?.stufe, 'block');
});

test('package-lock.json: nachgetragenes resolved bei bestehendem Paket → fremd warn, npm-Registry nichts', async () => {
  const lock = (resolved) => npmLock({ 'node_modules/kern-lib': { version: '1.2.0', ...(resolved && { resolved }), integrity: integ('A') } });
  const mit = async (resolved) => finde(await pruefeDateien([aenderung('package-lock.json', lock(null), lock(resolved)), manifestDazu]), QUELLE);
  const b = await mit(BOESE);
  assert.equal(b?.stufe, 'warn');
  assert.match(b.warum, /existing package/);
  assert.equal(await mit(reg('kern-lib', '1.2.0')), undefined);
});

// ---------------------------------------------------------------- Weißraum: mehrere Läufe in einer Zeile

test('appended/padding: ein zweiter, längerer Weißraum-Lauf verdeckt den ersten nicht', async () => {
  const PAD = 'appended/padding';
  const block = '};' + fuellung(500) + pseudoBlob(1200);
  for (const [name, zeile] of [
    ['ohne zweiten Lauf', block],
    ['zweiter Lauf länger', block + fuellung(501) + ';'],
    ['zweiter Lauf kürzer', block + fuellung(300) + ';'],
    ['kurzer Text und längerer Lauf davor', 'a;' + fuellung(501) + 'b;' + fuellung(500) + pseudoBlob(1200)],
    ['drei Läufe', block + fuellung(600) + ';' + fuellung(700) + ';'],
  ]) {
    for (const pfad of ['postcss.config.mjs', 'dist/index.js', 'a.min.js']) {
      const b = finde(await pruefeDateien([datei(pfad, [zeile])]), PAD);
      assert.equal(b?.stufe, 'block', `${name}: ${pfad}`);
    }
  }
  // Ohne bekannte Token zählt die Entropie; angehängter Weißraum darf sie nicht drücken.
  const ohneToken = Array.from({ length: 300 }, (_, i) => String.fromCharCode(33 + ((i * 37) % 90))).join('');
  assert.equal(finde(await pruefeDateien([datei('a.config.js', ['x;' + fuellung(200) + ohneToken + fuellung(5000) + ';'])]), PAD)?.stufe, 'warn');
  // Weißraum selbst ist kein Code: breite Tabellen mit kurzen Zellen bleiben ohne Befund.
  const tabelle = 'a: 1,' + fuellung(130) + '// fetch(x)' + fuellung(210) + '// b';
  assert.deepEqual((await pruefeDateien([datei('src/t.js', [tabelle])])).befunde, []);
});

// ---------------------------------------------------------------- Tarnung: druckbare Signatur am Anfang einer Textdatei

test('disguise/magic-bytes: Text oder kaputter Kopf hinter einer druckbaren Signatur → block, echte Köpfe → nichts', async () => {
  const MB = 'disguise/magic-bytes';
  const stufe = async (pfad, bytes) => finde(await pruefeDateien([{ filename: pfad, status: 'added', additions: 0, deletions: 0, sha: 'a'.repeat(40) }], { ladeBytes: async () => Buffer.from(bytes) }), MB)?.stufe;
  const rest = "=0;console.log('platzhalter');\n".repeat(20);
  for (const [pfad, kopf] of [['a.woff2', 'wOF2'], ['a.woff', 'wOFF'], ['a.ttf', 'true'], ['a.otf', 'OTTO'], ['a.llf', 'wOF2'], ['a.gif', 'GIF89a'], ['a.gif', 'GIF87a'], ['a.mp3', 'ID3']]) {
    assert.equal(await stufe(pfad, kopf + rest), 'block', `${pfad} ${kopf}`);
  }
  // Ein NUL-Byte in einem Kommentar macht aus Text keine Schrift: Hinter der Signatur muss der Aufbau stimmen.
  for (const [pfad, kopf] of [['a.woff2', 'wOF2'], ['a.woff2', 'wOF2OTTO'], ['a.woff', 'wOFF'], ['a.ttf', 'true'], ['a.otf', 'OTTO']]) {
    assert.equal(await stufe(pfad, `${kopf}=0;/*\0*/${rest}`), 'block', `${pfad} ${kopf} mit NUL`);
  }
  const hex = (h) => Buffer.concat([Buffer.from(h, 'hex'), Buffer.alloc(40)]);
  for (const [pfad, kopf] of [['a.woff2', '774f46320001000000015ff000130000'], ['a.woff2', '774f46324f54544f00015ff000130000'], ['a.woff', '774f46460001000000015ff000130000'], ['a.ttf', '74727565000c008000030040'], ['a.ttf', '00010000000c008000030040'], ['a.otf', '4f54544f000c008000030040'], ['a.gif', '4749463839612c012c01f70000']]) {
    assert.equal(await stufe(pfad, hex(kopf)), undefined, `${pfad} ${kopf}`);
  }
  assert.equal(await stufe('a.pdf', '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n'), undefined, 'PDF darf reiner Text sein');
});

test('disguise/magic-bytes: .eot wird geprüft (Kennung an Byte 34)', async () => {
  const eot = Buffer.alloc(80); eot.writeUInt32LE(80, 0); eot.write('LP', 34, 'latin1');
  const pruefe = async (bytes) => finde(await pruefeDateien([{ filename: 'fa-solid-900.eot', status: 'added', additions: 0, deletions: 0, sha: 'a'.repeat(40) }], { ladeBytes: async () => bytes }), 'disguise/magic-bytes');
  assert.equal(await pruefe(eot), undefined);
  assert.equal((await pruefe(Buffer.from("console.log('platzhalter');\n".repeat(5))))?.stufe, 'block');
});
