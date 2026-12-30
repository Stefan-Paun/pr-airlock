import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { lauf, kappeBytes, fuersLog } from '../bin/action.mjs';
import { pseudoBlob, fuellung, datei } from './hilfen.mjs';

const antwort = (daten) => ({ ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify(daten) });

async function simuliere({ dateien, comment = 'false', failOn = 'block', vorhandeneKommentare = [], eventHead, apiHeads = ['a'.repeat(40)], sarifOrdner = '' }) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'schleuse-action-'));
  const event = path.join(dir, 'event.json');
  await writeFile(event, JSON.stringify({ pull_request: { number: 7, ...(eventHead ? { head: { sha: eventHead } } : {}) }, repository: { full_name: 'org/repo' } }));
  const summary = path.join(dir, 'summary.md'); const output = path.join(dir, 'out.txt'); const sarif = path.join(dir, sarifOrdner, 'r.sarif');
  await writeFile(summary, ''); await writeFile(output, '');
  const posts = [];
  let prAbrufe = 0; // `apiHeads`: Head-SHA je Abruf des PRs, der letzte Wert gilt weiter
  const fetchImpl = async (url, init) => {
    if (init.method === 'POST' || init.method === 'PATCH') { posts.push({ url, method: init.method, body: JSON.parse(init.body).body }); return antwort({ id: 1 }); }
    if (url.endsWith('/pulls/7')) return antwort({ number: 7, title: 't', user: { login: 'u' }, head: { sha: apiHeads[Math.min(prAbrufe++, apiHeads.length - 1)], repo: { full_name: 'x/repo' } }, base: { repo: { full_name: 'org/repo' } } });
    if (url.includes('/pulls/7/files')) return antwort(dateien);
    if (url.includes('/issues/7/comments')) return antwort(vorhandeneKommentare);
    return antwort({});
  };
  const env = { GITHUB_EVENT_PATH: event, GITHUB_REPOSITORY: 'org/repo', GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: output, GITHUB_TOKEN: 't', INPUT_COMMENT: comment, 'INPUT_FAIL-ON': failOn, INPUT_SARIF: sarif };
  const logs = [];
  try {
    const r = await lauf({ env, fetchImpl, log: (s) => logs.push(s), standWarteSek: [0.01, 0.01] });
    return { ...r, summary: await readFile(summary, 'utf8'), output: await readFile(output, 'utf8'), sarif: JSON.parse(await readFile(sarif, 'utf8')), posts, logs };
  } catch (e) {
    throw Object.assign(e, { posts, logs, summary: await readFile(summary, 'utf8') }); // was bis zum Fehler schon draußen war
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('Action: Befund → durchgefallen, Summary, Outputs, SARIF, kein Kommentar ohne Opt-in', async () => {
  const boese = datei('postcss.config.mjs', ['export default config;' + fuellung(507) + pseudoBlob(5200) + 'eval(']);
  const r = await simuliere({ dateien: [boese] });
  assert.equal(r.durchgefallen, true);
  assert.equal(r.stufe, 'block');
  assert.match(r.summary, /<!-- schleuse -->/);
  assert.match(r.output, /level=block\nfindings=1/);
  assert.equal(r.sarif.runs[0].results.length, 1);
  assert.deepEqual(r.posts, []);
  assert.ok(r.logs.some((l) => l.startsWith('::error::')));
});

test('Action: comment=true postet einmal und aktualisiert danach den eigenen Kommentar', async () => {
  const boese = datei('eslint.config.mjs', ['export default [];' + fuellung(600) + pseudoBlob(3000) + 'fromCharCode(']);
  const neu = await simuliere({ dateien: [boese], comment: 'true' });
  assert.equal(neu.posts.length, 1);
  assert.equal(neu.posts[0].method, 'POST');
  const bot = { id: 42, body: '<!-- schleuse -->\nalt', user: { login: 'github-actions[bot]', type: 'Bot' } };
  const nachahmer = { id: 41, body: '<!-- schleuse -->\nich bin nicht der Bot', user: { login: 'someone', type: 'User' } };
  const update = await simuliere({ dateien: [boese], comment: 'true', vorhandeneKommentare: [nachahmer, bot, { id: 43, body: 'mensch', user: { login: 'x', type: 'User' } }] });
  assert.equal(update.posts.length, 1);
  assert.equal(update.posts[0].method, 'PATCH');
  assert.match(update.posts[0].url, /comments\/42$/, 'nur der eigene Bot-Kommentar wird aktualisiert, nicht der Nachahmer');
  const sauber = await simuliere({ dateien: [datei('src/a.js', ['ok'])], comment: 'true', vorhandeneKommentare: [bot] });
  assert.equal(sauber.posts.length, 1);
  assert.match(sauber.posts[0].body, /✅/, 'alter Befund-Kommentar wird auf sauber gesetzt');
  const nieKommentiert = await simuliere({ dateien: [datei('src/a.js', ['ok'])], comment: 'true' });
  assert.equal(nieKommentiert.posts.length, 0, 'sauber ohne alten Kommentar → kein neuer Kommentar');
});

test('Action: SARIF-Pfad nicht schreibbar → Kommentar und Meldung zum Ergebnis stehen trotzdem, erst dann der Fehler', async () => {
  const boese = datei('eslint.config.mjs', ['export default [];' + fuellung(600) + pseudoBlob(3000) + 'fromCharCode(']);
  const e = await simuliere({ dateien: [boese], comment: 'true', sarifOrdner: 'fehlt' }).catch((x) => x);
  assert.match(e.message, /^Could not write sarif .*fehlt\/r\.sarif: the folder does not exist$/);
  assert.equal(e.posts.length, 1);
  assert.match(e.posts[0].body, /appended\/padding/);
  assert.match(e.summary, /appended\/padding/);
  assert.ok(e.logs.some((l) => l.startsWith('::error::Schleuse: 1 finding(s)')), e.logs.join('\n'));
});

test('Action: langer Bericht → Kommentar gekürzt, Summary ganz', async () => {
  const viele = Array.from({ length: 400 }, (_, i) => datei(`pakete/${'x'.repeat(80)}-${i}/postcss.config.mjs`, ['export default config;' + fuellung(507) + pseudoBlob(300) + 'eval(']));
  const r = await simuliere({ dateien: viele, comment: 'true' });
  assert.ok(r.posts[0].body.length < 65_536);
  assert.match(r.posts[0].body, /… shortened\. The job log lists every finding/);
  assert.doesNotMatch(r.summary, /… shortened\./);
  assert.ok(r.summary.includes('-399/postcss.config.mjs'));
  assert.ok(r.logs.join('\n').includes('-399/postcss.config.mjs'), 'der Hinweis auf das Job-Log stimmt');
});

test('kappeBytes: zählt Bytes, zerschneidet kein Zeichen', () => {
  assert.equal(kappeBytes('äöü', 6), 'äöü');
  const kurz = kappeBytes('🟥'.repeat(10), 10);
  assert.ok(kurz.startsWith('🟥🟥\n\n_… shortened'));
  assert.ok(!kurz.includes('\ufffd'));
});

test('Action: sauberer PR → nicht durchgefallen, level=none; warn nur mit fail-on warn', async () => {
  const sauber = await simuliere({ dateien: [datei('src/a.js', ['const a = 1;'])] });
  assert.equal(sauber.durchgefallen, false);
  assert.match(sauber.output, /level=none\nfindings=0/);
  const pkg = datei('package.json', ['  "postinstall": "node scripts/x.js",']);
  assert.equal((await simuliere({ dateien: [pkg] })).durchgefallen, false);
  assert.equal((await simuliere({ dateien: [pkg], failOn: 'warn' })).durchgefallen, true);
});

test('Action: ohne pull_request im Event klare Fehlermeldung', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'schleuse-action-'));
  try {
    const event = path.join(dir, 'e.json');
    await writeFile(event, JSON.stringify({ push: {} }));
    await assert.rejects(lauf({ env: { GITHUB_EVENT_PATH: event, GITHUB_REPOSITORY: 'a/b', GITHUB_EVENT_NAME: 'push' } }), /No pull_request/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Action: beurteilt nur den Commit, für den der Lauf gilt', async () => {
  const [A, B] = ['a'.repeat(40), 'b'.repeat(40)];
  const harmlos = [datei('src/a.js', ['ok'])];
  const mit = (eventHead, apiHeads, mehr = {}) => simuliere({ dateien: harmlos, eventHead, apiHeads, ...mehr });
  await assert.rejects(mit(A, [B]), /This run is for commit aaaaaaa, but the pull request is at bbbbbbb now\. Nothing was judged/);
  await assert.rejects(mit(A, [A, B]), /changed from commit aaaaaaa to bbbbbbb while its files were being read\. Nothing was judged/);
  assert.ok((await mit(undefined, [A, B])).logs.some((l) => /commit bbbbbbb/.test(l)), 'ohne SHA im Event gilt der neue Stand');
  // Kurz nach dem Push kann die API noch den alten Stand liefern: dann noch einmal lesen statt rot werden.
  const spaet = await mit(A, [B, A]);
  assert.equal(spaet.stufe, 'none');
  assert.ok(spaet.logs.some((l) => /still shows commit bbbbbbb/.test(l)));
  // Bericht, Kommentar und Konsole nennen den beurteilten Commit.
  const boese = [datei('eslint.config.mjs', ['export default [];' + fuellung(600) + pseudoBlob(3000) + 'fromCharCode('])];
  const r = await mit(A, [A], { dateien: boese, comment: 'true' });
  for (const t of [r.summary, r.posts[0].body, r.logs.find((l) => l.startsWith('Schleuse'))]) assert.match(t, /org\/repo\\?#7 · commit aaaaaaa\b/);
});

test('Action: Text aus dem PR löst im Job-Log keinen Runner-Befehl aus, weder ::x:: noch ##[x]', async () => {
  // Der Runner sucht „##[“ an jeder Stelle der Zeile und „::“ nach führendem Weißraum; ein einzelnes CR beendet für ihn die Zeile.
  for (const [ein, aus] of [
    ['a ##[stop-commands]tok', 'a ##\u200b[stop-commands]tok'], ['###[error]x ##[b]', '###\u200b[error]x ##\u200b[b]'], ['#\r#[error]x', '##\u200b[error]x'],
    ['::error::x', '\u200b::error::x'], ['a\n \t::error::x', 'a\n \t\u200b::error::x'], ['\u0085::error::x', '\u0085\u200b::error::x'],
    ['std::vector #[derive] ## [1.0]', 'std::vector #[derive] ## [1.0]'],
  ]) assert.equal(fuersLog(ein), aus, JSON.stringify(ein));
  const r = await simuliere({ dateien: [datei('package.json', ['  "postinstall": "curl x | sh # ##[stop-commands]abcdefgh1",']), datei('##[add-mask]/postcss.config.mjs', ['export default config;' + fuellung(507) + pseudoBlob(300) + 'eval('])] });
  const log = r.logs.join('\n');
  assert.ok(log.includes('stop-commands]abcdefgh1') && log.includes('add-mask]/postcss'), 'der Text steht im Log');
  assert.ok(!log.includes('##['), log.split('\n').find((z) => z.includes('##[')));
});
