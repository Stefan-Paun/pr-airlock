// Kurze Ausfälle der GitHub-API: wiederholen, aber begrenzt, nur beim Lesen und nie mit „in Ordnung“ am Ende.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { client } from '../lib/github.mjs';
import { pruefePr } from '../lib/pruefung.mjs';
import { retryAfterSek, mitZufall, frist, ZEITLIMIT_MS, ZEITLIMIT_KURZ_MS } from '../lib/netz.mjs';
import { fakeGithub, sha, BOESE } from './uebersicht-hilfen.mjs';

const json = (daten, status = 200, headers = {}) => new Response(JSON.stringify(daten), { status, headers });
const reset = () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); };
const haengt = () => new Promise(() => {});
const stoppt = (anfang) => () => new Response(new ReadableStream({ start(c) { c.enqueue(Buffer.from(anfang)); } })); // danach kommt nichts mehr
const reisst = (anfang) => () => new Response(new ReadableStream({ start(c) { c.enqueue(Buffer.from(anfang)); }, pull(c) { c.error(new TypeError('terminated')); } }));

/** Client, dessen Anfragen der Reihe nach `antworten` bekommen (die letzte gilt weiter). Pausen werden nur notiert. */
function mitAntworten(antworten, opts = {}) {
  const pausen = []; const zeilen = []; const anfragen = [];
  const gh = client({
    token: 'GEHEIM', zufall: () => 0, zeitlimitMs: 20, pause: async (ms) => { pausen.push(ms / 1000); }, log: (z) => zeilen.push(z), ...opts,
    fetchImpl: async (url, init) => { anfragen.push({ url, init }); return antworten[Math.min(anfragen.length, antworten.length) - 1](); },
  });
  return { gh, pausen, zeilen, anfragen };
}
const gut = () => json({ number: 1 });
const BLOB = 'a'.repeat(40);

test('Lesen: 502, 503, 504, 500 und Verbindungsfehler werden wiederholt, nach 1, 3 und 9 Sekunden ist Schluss', async () => {
  for (const s of [500, 502, 503, 504]) {
    const f = mitAntworten([() => json('x', s), gut]);
    assert.equal((await f.gh.pr('a', 'b', 1)).number, 1);
    assert.deepEqual([f.anfragen.length, f.pausen], [2, [1]], String(s));
  }
  const netz = mitAntworten([reset, reset, gut]);
  assert.equal((await netz.gh.pr('a', 'b', 1)).number, 1);
  assert.deepEqual(netz.pausen, [1, 3]);
  const dauernd = mitAntworten([() => json('x', 503)]);
  await assert.rejects(dauernd.gh.pr('a', 'b', 1), (e) => e.status === 503);
  assert.deepEqual([dauernd.anfragen.length, dauernd.pausen], [4, [1, 3, 9]]);
});

test('Sofort ein Fehler: 401, 403 ohne Rate-Limit, 404, 422 und 501', async () => {
  for (const s of [401, 403, 404, 422, 501]) {
    const f = mitAntworten([() => json('x', s)]);
    await assert.rejects(f.gh.pr('a', 'b', 1), (e) => e.status === s);
    assert.deepEqual([f.anfragen.length, f.pausen], [1, []], String(s));
  }
});

test('Schreiben wird genau einmal gesendet: bei 502, bei Verbindungsfehler und ohne Antwort', async () => {
  for (const antwort of [() => json('x', 502), reset, haengt]) {
    const f = mitAntworten([antwort]);
    await assert.rejects(f.gh.kommentarSetzen('a', 'b', 1, 'x'));
    await assert.rejects(f.gh.kommentarAendern('a', 'b', 1, 'x'));
    assert.deepEqual([f.anfragen.map((a) => a.init.method), f.pausen], [['POST', 'PATCH'], []]);
  }
});

test('Zeitlimit: Anfrage ohne Antwort wird abgebrochen und wiederholt, auch wenn erst der Antworttext hängt oder abreißt', async () => {
  for (const [name, stoerung] of [['keine Antwort', haengt], ['Text hängt', stoppt('{"num')], ['Text reißt ab', reisst('{"num')]]) {
    const f = mitAntworten([stoerung, gut]);
    assert.equal((await f.gh.pr('a', 'b', 1)).number, 1, name);
    assert.equal(f.anfragen.length, 2, name);
  }
  const nie = mitAntworten([haengt]);
  await assert.rejects(nie.gh.pr('a', 'b', 1), /^Error: Could not reach api\.github\.com \(no answer within 0\.02 s\)$/);
  assert.equal(nie.anfragen.length, 4);
  assert.ok(nie.anfragen.every((a) => a.init.signal.aborted), 'die Anfrage selbst ist abgebrochen, nicht nur das Warten');
});

test('Blob: Abbruch oder Stillstand mitten im Datenstrom ist ein Fehler und liefert nie die Bytes bis dahin', async () => {
  for (const stoerung of [stoppt('halb'), reisst('halb')]) {
    const einmal = mitAntworten([stoerung, () => new Response('ganzer Inhalt')]);
    assert.equal((await einmal.gh.blobBytes('a', 'b', BLOB)).toString(), 'ganzer Inhalt');
    const immer = mitAntworten([stoerung]);
    await assert.rejects(immer.gh.blobBytes('a', 'b', BLOB), /Could not reach/);
    await assert.rejects(immer.gh.dateiAn('a', 'b', '.schleuse.json', BLOB), /Could not reach/);
  }
});

test('Blob: Das Zeitlimit gilt je Leseschritt, ein langsamer, aber stetiger Strom kommt ganz an', async () => {
  const langsam = () => { let i = 0; return new Response(new ReadableStream({ async pull(c) { await new Promise((r) => setTimeout(r, 50)); if (i++ < 8) c.enqueue(Buffer.from('x')); else c.close(); } })); };
  const f = mitAntworten([langsam], { zeitlimitMs: 300 });
  assert.equal((await f.gh.blobBytes('a', 'b', BLOB)).toString(), 'x'.repeat(8));
  assert.equal(f.anfragen.length, 1);
});

test('Retry-After hat Vorrang, und nach fünf Minuten Ausfall im Lauf wird nichts mehr wiederholt', async () => {
  const f = mitAntworten([() => json('x', 503, { 'retry-after': '110' })]);
  await assert.rejects(f.gh.pr('a', 'b', 1));
  assert.deepEqual(f.pausen, [110, 110], 'eine dritte Pause läge über der Grenze');
  await assert.rejects(f.gh.pr('a', 'b', 2));
  assert.deepEqual([f.pausen.length, f.anfragen.length], [2, 4], 'gilt für den ganzen Lauf');
  // GitHub schickt x-ratelimit-reset bei jeder Antwort mit. Bei einem Serverfehler sagt der Wert nichts.
  const mitReset = mitAntworten([() => json('x', 502, { 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 90) }), gut]);
  await mitReset.gh.pr('a', 'b', 1);
  assert.deepEqual(mitReset.pausen, [1]);
});

test('Auch die Zeit in hängenden Versuchen zählt; danach gilt das kurze Zeitlimit statt 30 Sekunden', async (t) => {
  assert.deepEqual([ZEITLIMIT_MS, ZEITLIMIT_KURZ_MS], [30_000, 5_000]);
  const fristen = []; const echt = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...r) => { fristen.push(ms); return echt(fn, ms, ...r); });
  let uhrzeit = 0; // jeder Versuch kostet 160 Sekunden
  const f = mitAntworten([() => { uhrzeit += 160_000; return reset(); }], { zeitlimitMs: undefined, jetzt: () => uhrzeit });
  await assert.rejects(f.gh.pr('a', 'b', 1));
  assert.deepEqual([f.anfragen.length, f.pausen], [2, [1]]);
  await assert.rejects(f.gh.pr('a', 'b', 1));
  assert.deepEqual([f.anfragen.length, fristen], [3, [30_000, 30_000, 5_000]]);
});

test('Pausen enthalten den Zufallsanteil, und ein Abbruch des Datenstroms, der nie fertig wird, hält nichts auf', { timeout: 5000 }, async () => {
  const f = mitAntworten([reset, gut], { zufall: () => 1 });
  await f.gh.pr('a', 'b', 1);
  assert.deepEqual(f.pausen, [1.25]);
  let abgebrochen = 0;
  const gross = () => new Response(new ReadableStream({ pull(c) { c.enqueue(Buffer.from('xxxx')); }, cancel() { abgebrochen++; return new Promise(() => {}); } }));
  assert.equal((await mitAntworten([gross]).gh.blobBytes('a', 'b', BLOB, 6)).toString(), 'xxxxxx');
  assert.equal(abgebrochen, 1);
});

test('retryAfterSek, mitZufall, frist', async () => {
  const kopf = (v) => retryAfterSek({ headers: new Headers(v === null ? {} : { 'retry-after': v }) });
  assert.deepEqual(['7', '0', '9999', 'bald', null].map(kopf), [7, 1, 120, null, null]);
  const datum = kopf(new Date(Date.now() + 30_000).toUTCString());
  assert.ok(datum >= 28 && datum <= 31, String(datum));
  assert.deepEqual([mitZufall(4, () => 0), mitZufall(4, () => 1)], [4, 5]);
  const uhr = frist(5); uhr.ende(); uhr.neu(); // nach dem Ende läuft sie nicht wieder an
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(uhr.signal.aborted, false);
});

test('Log-Zeilen: englisch, ohne Token und ohne Query', async () => {
  const f = mitAntworten([() => json('x', 502), () => { throw new TypeError('Bearer GEHEIM'); }, () => json([])]);
  await f.gh.prDateien('a', 'b', 1);
  assert.deepEqual(f.zeilen, [
    'github: GitHub 502 for /repos/a/b/pulls/1/files: "x", trying again in 1 s',
    'github: Could not reach api.github.com (Bearer ***), trying again in 3 s']);
});

const datei = (filename) => ({ filename, status: 'added', additions: 0, deletions: 0, sha: sha(7) });
/** `pruefePr` gegen ein GitHub, bei dem jede Adresse, die auf `muster` passt, dauernd ausfällt. */
const pruefeMitAusfall = (muster, datei1, stoerung) => pruefePr(client({
  fetchImpl: fakeGithub([{ nummer: 1, dateien: [datei1] }], { stoere: (url) => (muster.test(url) ? stoerung : null) }).fetchImpl, pause: async () => {},
}), { owner: 'a', repo: 'b', nummer: 1 });

test('Nach dem letzten Versuch nie „in Ordnung“: PR und Dateiliste scheitern, Inhalte und Konfiguration werden zum Befund', async () => {
  for (const stoerung of [{ status: 503 }, { wirf: 'ECONNRESET' }]) {
    for (const muster of [/\/pulls\/1$/, /\/files\?/]) await assert.rejects(pruefeMitAusfall(muster, datei('a.js'), stoerung), /GitHub 503|Could not reach/);
    for (const [name, stufe] of [['src/a.js', 'block'], ['public/a.woff2', 'block'], ['public/a.png', 'warn']]) {
      const r = await pruefeMitAusfall(/\/git\/blobs\//, datei(name), stoerung);
      assert.deepEqual(r.befunde.map((b) => [b.regel, b.stufe, b.datei]), [['check/incomplete', stufe, name]]);
    }
    const r = await pruefeMitAusfall(/\/contents\//, { ...BOESE, patch: '@@ -1 +1 @@\n+x' }, stoerung);
    assert.deepEqual(r.befunde.map((b) => [b.regel, b.stufe]), [['config/invalid', 'block']]);
  }
});

test('CLI und Action enden mit Exit 2, wenn PR oder Dateiliste dauernd ausfallen', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'schleuse-netz-'));
  const von = (rel) => fileURLToPath(new URL(rel, import.meta.url));
  try {
    const event = path.join(dir, 'event.json');
    writeFileSync(event, JSON.stringify({ pull_request: { number: 1, head: { sha: sha(1) } } }));
    const vorspann = path.join(dir, 'vorspann.mjs');
    for (const [muster, soll] of [['/\\/pulls\\/1$/', 2], ['/\\/files\\?/', 2], ['/nie/', 0]]) {
      // Pausen dauern hier keine Zeit; das Zeitlimit von 30 Sekunden bleibt, wie es ist.
      writeFileSync(vorspann, `import { fakeGithub } from ${JSON.stringify(new URL('./uebersicht-hilfen.mjs', import.meta.url).href)};
const echt = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...rest) => echt(fn, ms >= 30000 ? ms : 0, ...rest);
globalThis.fetch = fakeGithub([{ nummer: 1 }], { stoere: (url) => (${muster}.test(url) ? { status: 502 } : null) }).fetchImpl;\n`);
      const env = { ...process.env, GITHUB_ACTIONS: '', GITHUB_TOKEN: 'GEHEIM', GITHUB_EVENT_PATH: event, GITHUB_REPOSITORY: 'a/b', GITHUB_API_URL: '', GITHUB_STEP_SUMMARY: '', GITHUB_OUTPUT: '' };
      for (const args of [[von('../bin/schleuse.mjs'), 'pr', 'a/b#1'], [von('../bin/action.mjs')]]) {
        const r = spawnSync(process.execPath, ['--import', pathToFileURL(vorspann).href, ...args], { encoding: 'utf8', env });
        assert.equal(r.status, soll, `${args[0]} ${muster}: ${r.stdout}${r.stderr}`);
        if (soll === 2) { assert.match(r.stdout + r.stderr, /schleuse: GitHub 502/); assert.doesNotMatch(r.stdout, /Nothing suspicious|Result: passed/); }
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
