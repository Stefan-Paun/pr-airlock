// `schleuse prs`: Berichte, Argumente und die CLI als eigener Prozess (fetch wird vor dem Start ersetzt, kein Netz).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from '../bin/schleuse.mjs';
import { client } from '../lib/github.mjs';
import { pruefeOffene } from '../lib/uebersicht.mjs';
import { uebersichtKonsole, uebersichtMarkdown, uebersichtJson } from '../lib/bericht/uebersicht.mjs';
import { fakeGithub, sha, BOESE } from './uebersicht-hilfen.mjs';

const BIN = fileURLToPath(new URL('../bin/schleuse.mjs', import.meta.url));
const HILFEN = new URL('./uebersicht-hilfen.mjs', import.meta.url).href;
const uebersicht = (prs, opts = {}, fake = {}) => pruefeOffene(client({ fetchImpl: fakeGithub(prs, fake).fetchImpl, warteSek: [], netzWarteSek: [] }), { owner: 'a', repo: 'b' }, opts);
const konsole = (u) => uebersichtKonsole(u, { farben: false });

test('parseArgs: prs mit Limit; unpassende Optionen werden klar abgelehnt', () => {
  assert.equal(parseArgs(['prs', 'a/b']).limit, 50);
  assert.equal(parseArgs(['prs', 'a/b', '--limit', '7', '--fail-on', 'warn']).limit, 7);
  for (const l of ['0', '-1', '1.5', 'x', '', '1e3', '3001']) assert.throws(() => parseArgs(['prs', 'a/b', '--limit', l]), /--limit must be/, l);
  assert.throws(() => parseArgs(['prs']), /Which repository/);
  assert.throws(() => parseArgs(['prs', 'a/b', 'c/d']), /Which repository/);
  assert.throws(() => parseArgs(['prs', 'a/b', '--sarif', 'x']), /different commits/);
  assert.throws(() => parseArgs(['prs', 'a/b', '--base', 'main']), /do not apply/);
  assert.throws(() => parseArgs(['prs', 'a/b', '--fail-on', 'nie']), /--fail-on must be/);
  for (const b of [['pr', 'a/b#1'], ['scan'], ['selftest'], ['config', 'show']]) assert.throws(() => parseArgs([...b, '--limit', '3']), /only applies to prs/, b[0]);
});

test('Konsole: block zuerst, nicht geprüfte PRs mit Grund, Rest jenseits des Limits, Fazit', async () => {
  const prs = [{ nummer: 1 }, { nummer: 2, titel: 'harmlos' }, { nummer: 3 }, { nummer: 14, titel: 'boese', dateien: [BOESE] }, { nummer: 15 }];
  const u = await uebersicht(prs, { limit: 4 }, { stoere: (url) => (/\/pulls\/3$/.test(url) ? { status: 404 } : null) });
  const z = konsole(u).split('\n');
  assert.equal(z[0], 'Schleuse · a/b · 5 open pull requests, 3 checked');
  assert.match(z[1], /^ {2}BLOCK #14 {2}0000000 {2}\d block · 0 warn · 0 info {2}boese$/);
  assert.match(z[2], /appended\/padding/);
  assert.match(z[3], /^ {2}- {5}#15 {2}0000000 {2}no finding +PR 15$/);
  const text = z.join('\n');
  assert.match(text, /Not checked \(1\):\n {2}\? {5}#3 .*\n +GitHub 404/);
  assert.match(text, /! 1 older open pull request was not checked \(--limit 4, newest first\)/);
  assert.match(text, /none of the shapes Schleuse knows/);
  assert.match(z.at(-1), /Result: NOT passed: #14\. Details: schleuse pr a\/b#14\. 1 could not be checked/);
});

test('Ungeprüft liest sich nirgends wie bestanden; keine offenen PRs ist kein Freispruch', async () => {
  const u = await uebersicht([{ nummer: 1 }], {}, { stoere: (url) => (/\/pulls\/1$/.test(url) ? { limit: true } : null) });
  for (const t of [konsole(u), uebersichtMarkdown(u)]) {
    assert.match(t, /INCOMPLETE/); assert.match(t, /rate limit is used up/); assert.match(t, /#1/);
    assert.doesNotMatch(t, /passed|no finding/i);
  }
  const j = uebersichtJson(u);
  assert.deepEqual([j.pullRequests, j.stoppedByRateLimit, j.notChecked[0].number, j.notChecked[0].rateLimit], [[], true, 1, true]);
  assert.match(konsole(await uebersicht([])), /0 open pull requests, 0 checked\n {2}Result: nothing to check\.$/);
});

test('Präparierter Titel: keine Steuerzeichen, keine zweite Zeile, kein Markdown, keine Erwähnung', async () => {
  const titel = '\x1b[2J\x1b]0;x\x07A\u202eB\r\n::error::x | `c` [x](http://evil.example) <img src=x> @someone **f**';
  const u = await uebersicht([{ nummer: 1, titel }, { nummer: 2, titel }, { nummer: 3, titel: '\u202e' }], {}, { stoere: (url) => (/\/pulls\/2$/.test(url) ? { status: 404 } : null) });
  const steuer = /[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/;
  for (const t of [konsole(u), uebersichtMarkdown(u), JSON.stringify(uebersichtJson(u))]) assert.doesNotMatch(t, steuer);
  assert.ok(konsole(u).split('\n').every((z) => !z.trimStart().startsWith('::')));
  const m = uebersichtMarkdown(u);
  const zeilen = m.split('\n').filter((z) => /^\| .*#[12]` /.test(z));
  assert.equal(zeilen.length, 2);
  assert.deepEqual(zeilen.map((z) => z.split('|').length), [8, 6], 'der Titel öffnet keine neue Spalte');
  assert.doesNotMatch(m.replace(/`[^`\n]*`/g, ''), /evil|<img|@someone|\*\*f/);
  assert.match(konsole(u), /\(no title\)/);
});

test('JSON: alle Felder, Zahl der übrigen PRs immer dabei', async () => {
  const j = uebersichtJson(await uebersicht([{ nummer: 1 }, { nummer: 2, dateien: [BOESE] }], { limit: 1 }));
  assert.deepEqual({ ...j, pullRequests: undefined }, { repository: 'a/b', open: 2, openIsMinimum: false, limit: 1, beyondLimit: 1, stoppedByRateLimit: false, notChecked: [], pullRequests: undefined });
  const [p] = j.pullRequests;
  assert.deepEqual([p.number, p.title, p.headSha, p.level, p.failOn, p.reachesFailOn, p.suppressed, p.notes], [2, 'PR 2', sha(2), 'block', 'block', true, 0, []]);
  assert.ok(p.counts.block >= 1 && p.rules.includes('appended/padding'));
});

test('CLI prs: alle drei Exit-Codes, Berichte auf der Platte, --sarif und kaputte Liste sind Exit 2', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'schleuse-prs-'));
  try {
    const cli = (prs, stoerung, ...args) => {
      const vorspann = path.join(dir, 'vorspann.mjs');
      writeFileSync(vorspann, `import { fakeGithub, BOESE } from ${JSON.stringify(HILFEN)};\nconst prs = ${JSON.stringify(prs)}.map((p) => (p.boese ? { ...p, dateien: [BOESE] } : p));\nglobalThis.fetch = fakeGithub(prs, { stoere: (url) => (${stoerung}) }).fetchImpl;\n`);
      return spawnSync(process.execPath, ['--import', pathToFileURL(vorspann).href, BIN, 'prs', 'a/b', ...args], { encoding: 'utf8', env: { ...process.env, GITHUB_TOKEN: 'GEHEIM' } });
    };
    const defekt = "/\\/pulls\\/2$/.test(url) ? { status: 404 } : null";
    const json = path.join(dir, 'u.json'); const md = path.join(dir, 'u.md');
    const sauber = cli([{ nummer: 1 }, { nummer: 2 }], 'null', '--json', json, '--md', md);
    assert.equal(sauber.status, 0, sauber.stderr);
    assert.match(sauber.stdout, /2 checked/);
    assert.equal(JSON.parse(readFileSync(json, 'utf8')).pullRequests.length, 2);
    assert.match(readFileSync(md, 'utf8'), /^### Schleuse/);
    assert.equal(cli([{ nummer: 1 }, { nummer: 2 }], defekt).status, 2);
    const boese = cli([{ nummer: 1, boese: true }, { nummer: 2 }], defekt);
    assert.equal(boese.status, 1);
    assert.ok(!(boese.stdout + boese.stderr).includes('GEHEIM'));
    assert.equal(cli([{ nummer: 1, boese: true }, { nummer: 2 }], 'null', '--limit', '1').status, 0);
    const sarif = path.join(dir, 'x.sarif');
    const abgelehnt = cli([{ nummer: 1 }], 'null', '--sarif', sarif);
    assert.deepEqual([abgelehnt.status, existsSync(sarif)], [2, false]);
    const kaputt = cli([], '{ status: 404 }');
    assert.deepEqual([kaputt.status, kaputt.stdout], [2, '']);
    assert.match(kaputt.stderr, /^schleuse: GitHub 404/m);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Hinweise stehen im Klartext da: Ein PR mit ungelesener Datei sieht nicht sauber aus; Emoji im Titel bleibt ganz', async () => {
  const exe = { filename: 'tool.exe', status: 'added', additions: 0, deletions: 0, sha: sha(9) };
  const u = await uebersicht([{ nummer: 1, dateien: [exe], titel: 'x'.repeat(78) + '😀'.repeat(80) }]);
  for (const t of [konsole(u), uebersichtMarkdown(u)]) { assert.match(t, /tool\.exe/); assert.ok(t.isWellFormed()); }
});
