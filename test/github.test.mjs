import { test } from 'node:test';
import assert from 'node:assert/strict';
import { client, parsePrRef } from '../lib/github.mjs';
import { pruefePr, pruefeLokal } from '../lib/pruefung.mjs';
import { pseudoBlob, fuellung, datei } from './hilfen.mjs';

const antwort = (daten, status = 200, headers = {}) => ({ ok: status < 400, status, headers: new Headers(headers), text: async () => JSON.stringify(daten) });

test('parsePrRef versteht owner/repo#n und PR-URLs', () => {
  assert.deepEqual(parsePrRef('shadcn-ui/ui#7716'), { owner: 'shadcn-ui', repo: 'ui', nummer: 7716 });
  assert.deepEqual(parsePrRef('https://github.com/nodejs/undici/pull/6054/'), { owner: 'nodejs', repo: 'undici', nummer: 6054 });
  assert.throws(() => parsePrRef('nur-text'), /Not a PR reference/);
});

test('client: Token nur im Header, Pagination, Blob-Dekodierung, Fehlertext ohne Query, Retry mit kurzen Wartezeiten', async () => {
  const aufrufe = [];
  let gesperrt = true;
  const fetchImpl = async (url, init) => {
    aufrufe.push({ url, auth: init.headers.Authorization, method: init.method });
    if (url.includes('/files?')) {
      const seite = Number(/[?&]page=(\d+)/.exec(url)[1]);
      return antwort(seite === 1 ? Array.from({ length: 100 }, (_, i) => ({ filename: `f${i}` })) : [{ filename: 'letzte' }]);
    }
    if (url.includes('/git/blobs/')) {
      assert.equal(init.headers.Accept, 'application/vnd.github.raw+json');
      const bytes = Buffer.concat([Buffer.from('774f4632abcd', 'hex'), Buffer.alloc(10_000, 1)]);
      return { ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), text: async () => '' };
    }
    if (url.includes('/pulls/9')) { if (gesperrt) { gesperrt = false; return antwort({ message: 'API rate limit exceeded' }, 403, { 'retry-after': '0' }); } return antwort({ number: 9 }); }
    if (url.includes('/pulls/403')) return antwort({ message: 'Resource not accessible' }, 403);
    if (url.includes('/pulls/404')) return antwort({ message: 'Not Found' }, 404);
    return antwort({});
  };
  const gh = client({ token: 'GEHEIM', fetchImpl, warteSek: [0.01, 0.01, 0.01] });
  const dateien = await gh.prDateien('a', 'b', 1);
  assert.equal(dateien.length, 101);
  assert.ok(aufrufe.every((a) => a.auth === 'Bearer GEHEIM' && !a.url.includes('GEHEIM')));
  const bytes = await gh.blobBytes('a', 'b', 'a'.repeat(40), 6);
  assert.equal(bytes.toString('hex'), '774f4632abcd', 'auf maxBytes gekappt');
  assert.equal(await gh.blobBytes('a', 'b', 'nicht-hex'), null);
  const pr = await gh.pr('a', 'b', 9);
  assert.equal(pr.number, 9);
  await assert.rejects(gh.pr('a', 'b', 404), (e) => /GitHub 404 for \/repos\/a\/b\/pulls\/404/.test(e.message) && !e.message.includes('GEHEIM'));
  const vorher = aufrufe.length;
  await assert.rejects(gh.pr('a', 'b', 403), /GitHub 403/);
  assert.equal(aufrufe.length - vorher, 1, 'echtes 403 ohne Rate-Limit-Anzeichen wird nicht wiederholt');
});

test('client: verbrauchtes Stundenlimit bricht sofort ab, statt minutenlang zu warten', async () => {
  const inSek = (n) => String(Math.floor(Date.now() / 1000) + n);
  const lauf = async (token, headers) => {
    let anfragen = 0; const zeilen = [];
    const gh = client({ token, warteSek: [0.01], log: (z) => zeilen.push(z), fetchImpl: async () => { anfragen++; return antwort({ message: 'API rate limit exceeded' }, 403, headers); } });
    const fehler = [];
    for (const nr of [1, 2]) fehler.push(await gh.pr('a', 'b', nr).catch((e) => e));
    return { anfragen, zeilen, fehler };
  };
  const lang = { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': inSek(1800) };
  const ohne = await lauf(null, lang);
  assert.equal(ohne.anfragen, 1, 'keine Wiederholung und keine weitere Anfrage nach der Sperre');
  assert.deepEqual(ohne.zeilen, []);
  for (const e of ohne.fehler) assert.match(e.message, /rate limit used up, resets in (30|31) min\. .*60 requests per hour: set GITHUB_TOKEN/);
  const mit = await lauf('GEHEIM', lang);
  assert.match(mit.fehler[0].message, /resets in (30|31) min\.$/, 'mit Token kein Token-Hinweis');
  // Kurz vor der Rückstellung lohnt Warten weiterhin, ebenso bei retry-after (sekundäres Limit).
  const kurz = await lauf(null, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': inSek(0) });
  assert.equal(kurz.anfragen, 4);
  const sekundaer = await lauf(null, { ...lang, 'retry-after': '0' });
  assert.equal(sekundaer.anfragen, 4);
});

test('pruefePr: erkennt Fork, lädt Blobs nur für Binärdateien, liefert Meta', async () => {
  const boese = datei('postcss.config.mjs', ['export default config;' + fuellung(507) + "global['!']='8-1';" + pseudoBlob(5200)]);
  const font = { filename: 'public/fonts/fa-solid-400.woff2', status: 'added', additions: 0, deletions: 0, sha: 'b'.repeat(40) };
  const blobs = [];
  const gh = {
    pr: async () => ({ title: 'feat: x', user: { login: 'someone' }, head: { sha: 'c'.repeat(40), repo: { full_name: 'someone/ui' } }, base: { repo: { full_name: 'org/ui' } } }),
    prDateien: async () => [boese, font, datei('README.md', ['hi'])],
    blobBytes: async (o, r, sha) => { blobs.push(sha); return Buffer.from("global['r']=require;eval(" + pseudoBlob(200)); },
  };
  const e = await pruefePr(gh, { owner: 'org', repo: 'ui', nummer: 5 });
  assert.equal(e.meta.ausFork, true);
  assert.equal(e.meta.stufe, 'block');
  assert.deepEqual(blobs, ['b'.repeat(40)]);
  const regeln = e.befunde.map((b) => b.regel).sort();
  assert.ok(regeln.includes('appended/padding') && regeln.includes('disguise/magic-bytes'), regeln.join(','));
});

test('pruefeLokal: Textdateien als Diff, Binärdateien nur Magic-Bytes', async () => {
  const e = await pruefeLokal([
    { pfad: 'tailwind.config.js', bytes: Buffer.from('module.exports = {};' + fuellung(600) + pseudoBlob(4000) + 'fromCharCode(') },
    { pfad: 'ok.woff2', bytes: Buffer.from('774f46320001000000015ff000130000', 'hex') },
    { pfad: 'bad.woff2', bytes: Buffer.from('var x = require("child_process");' + pseudoBlob(100)) },
  ]);
  const regeln = e.befunde.map((b) => `${b.datei}:${b.regel}`).sort();
  assert.deepEqual(regeln, ['bad.woff2:disguise/magic-bytes', 'tailwind.config.js:appended/padding']);
});

// ---------------------------------------------------------------- Netzwackler

const netzfehler = (cause) => Object.assign(new TypeError('fetch failed'), { cause });
const SCHRIFT = { filename: 'public/a.woff2', status: 'added', additions: 0, deletions: 0, sha: 'a'.repeat(40) };
const schriftAntwort = () => { const b = Buffer.concat([Buffer.from('774f46320001000000015ff000130000', 'hex'), Buffer.alloc(200, 1)]); return new Response(b); };
/** PR mit einer Schrift, deren Blob-Abruf der Reihe nach `stoerungen` erlebt und danach klappt. */
async function pruefeMitStoerung(stoerungen) {
  let blobs = 0;
  const fetchImpl = async (url) => {
    if (url.includes('/files?')) return antwort([SCHRIFT]);
    if (!url.includes('/git/blobs/')) return url.includes('/contents/') ? antwort({}, 404) : antwort({ number: 1, changed_files: 1, base: { sha: 'b'.repeat(40), repo: { full_name: 'a/b' } }, head: { sha: 'c'.repeat(40), repo: { full_name: 'a/b' } } });
    const s = stoerungen[blobs++];
    return s ? s() : schriftAntwort();
  };
  const zeilen = [];
  const r = await pruefePr(client({ token: 'GEHEIM', fetchImpl, netzWarteSek: [0.01, 0.01], log: (z) => zeilen.push(z) }), { owner: 'a', repo: 'b', nummer: 1 });
  return { befunde: r.befunde.map((b) => `${b.regel} ${b.stufe} ${b.warum}`), blobs, zeilen };
}

test('client: ein einzelner Netzfehler macht einen sauberen PR nicht rot, ein dauerhafter schon', async () => {
  const abbruch = () => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(4)); c.error(new TypeError('terminated')); } }));
  for (const [name, stoerung] of [['502', () => antwort('x', 502)], ['503', () => antwort('x', 503)], ['Verbindung', () => { throw netzfehler({ code: 'ECONNRESET' }); }], ['Abbruch mitten im Inhalt', abbruch]]) {
    const r = await pruefeMitStoerung([stoerung]);
    assert.deepEqual([r.befunde, r.blobs], [[], 2], name);
    assert.ok(r.zeilen.some((z) => /trying again/.test(z)), name);
  }
  const dauernd = await pruefeMitStoerung(Array(9).fill(() => { throw netzfehler({ code: 'ECONNRESET' }); }));
  assert.equal(dauernd.blobs, 3);
  assert.equal(dauernd.befunde.length, 1);
  assert.match(dauernd.befunde[0], /^check\/incomplete block Content not loadable: Could not reach api\.github\.com \(ECONNRESET\)/);
});

test('client: Schreiben wird nie wiederholt, und ein langer Ausfall kostet nur begrenzt viele Wiederholungen', async () => {
  let n = 0;
  const gh = client({ token: 't', netzWarteSek: [0.001, 0.001], fetchImpl: async () => { n++; throw netzfehler({ code: 'ECONNRESET' }); } });
  await assert.rejects(gh.kommentarSetzen('a', 'b', 1, 'x'), /Could not reach/);
  await assert.rejects(gh.kommentarAendern('a', 'b', 1, 'x'), /Could not reach/);
  assert.equal(n, 2);
  n = 0;
  for (let i = 0; i < 50; i++) await assert.rejects(gh.blobBytes('a', 'b', 'a'.repeat(40)));
  assert.equal(n, 50 + 10);
});

test('client: Netzfehler nennen Host und Ursache, nie den Token', async () => {
  const meldung = (cause, text) => client({ token: 'GEHEIM', netzWarteSek: [], fetchImpl: async () => { throw Object.assign(new TypeError(text ?? 'fetch failed'), { cause }); } }).pr('a', 'b', 1).then(() => null, (e) => e.message);
  assert.equal(await meldung({ code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND api.github.com' }), 'Could not reach api.github.com (ENOTFOUND)');
  assert.equal(await meldung(new AggregateError([{ code: 'ECONNREFUSED' }])), 'Could not reach api.github.com (ECONNREFUSED)');
  assert.equal(await meldung({ code: 0, message: 'Request was cancelled.' }), 'Could not reach api.github.com (Request was cancelled.)');
  assert.equal(await meldung(undefined, 'Header "Bearer GEHEIM" is invalid'), 'Could not reach api.github.com (Header "Bearer ***" is invalid)');
});
