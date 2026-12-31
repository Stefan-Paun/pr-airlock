// disguise/data-after-end: Daten hinter dem Ende von Bildern und Schriften.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pruefeDateien, BLOB_KOPF } from '../lib/regeln/index.mjs';
import { pruefeDatenende, ordneRestEin, ENDE_GRENZEN } from '../lib/regeln/datenende.mjs';
import { ladeKonfig } from '../lib/konfig/schema.mjs';
import { wirksameKonfig, wendeKonfigAn } from '../lib/konfig/anwenden.mjs';
import { FORMATE, png, chunk } from './container-hilfen.mjs';

const REGEL = 'disguise/data-after-end';
const MB = 1024 * 1024;
const TEXT = Buffer.from('platzhalter ohne wirkung; '.repeat(10));
const binaer = (n) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 167 + 131) % 256));
const eintrag = (filename, extra = {}) => ({ filename, status: 'added', additions: 0, deletions: 0, sha: 'a'.repeat(40), ...extra });
const mit = (...teile) => Buffer.concat(teile);
/** Prüft Dateien { Name: Bytes } mit einem Lader, der wie die API abschneidet, und zählt die Abrufe. */
async function pruefe(dateien, opts = {}) {
  const abrufe = [];
  const r = await pruefeDateien(Object.keys(dateien).map((n) => eintrag(n)), { ladeBytes: async (d, max) => { abrufe.push([d.filename, max]); return dateien[d.filename]?.subarray(0, max) ?? null; }, ...opts });
  return { ...r, abrufe, stufen: r.befunde.map((b) => `${b.regel} ${b.stufe}`) };
}

for (const [ext, { gut, kaputt }] of Object.entries(FORMATE)) {
  test(`${REGEL} .${ext}: Text → warn, Binärrest → info, Auffüllung → nichts, kaputt → Hinweis`, async () => {
    const lauf = (b) => pruefe({ [`a.${ext}`]: b });
    for (const sauber of [gut, mit(gut, Buffer.alloc(5000)), mit(gut, Buffer.alloc(40), Buffer.from('0123456789abcdef'))]) {
      const r = await lauf(sauber);
      assert.deepEqual([r.stufen, r.hinweise], [[], []]);
    }
    const t = await lauf(mit(gut, TEXT));
    assert.deepEqual([t.stufen, t.hinweise], [[`${REGEL} warn`], []]);
    assert.match(t.befunde[0].warum, new RegExp(`\\.${ext} file ends at byte ${gut.length}, but ${TEXT.length} more bytes follow\\. It is mostly text`));
    assert.match(t.befunde[0].auszug, /^platzhalter ohne wirkung/);
    const b = await lauf(mit(gut, binaer(300)));
    assert.deepEqual([b.stufen, b.befunde[0].auszug], [[`${REGEL} info`], '']);
    // Abgeschnitten ab einer Stelle, an der der Kopf noch als echt gilt.
    for (const x of [kaputt, gut.subarray(0, gut.length - 5)]) {
      const r = await lauf(x);
      assert.deepEqual(r.stufen, []);
      assert.match(r.hinweise.join('\n'), new RegExp(`^End of file not checked .*damaged, cut off.*: a\\.${ext}$`));
    }
  });
}

test('Einordnung des Rests: Grenzen, Code-Token, andere Kodierungen', () => {
  const stufe = (b) => ordneRestEin(Buffer.from(b))?.stufe ?? null;
  assert.equal(stufe('x'.repeat(16)), null);
  assert.equal(stufe('x'.repeat(17)), 'info');
  assert.equal(stufe('x'.repeat(199)), 'info');
  assert.equal(stufe('x'.repeat(200)), 'warn');
  assert.equal(stufe(mit(binaer(5000), Buffer.from('fromCharCode'), binaer(5000))), 'warn', 'Token im Binärrest');
  assert.equal(stufe(Buffer.from('x = 1; '.repeat(40), 'utf16le')), 'warn', 'UTF-16');
  assert.equal(stufe('Платzhalter текст '.repeat(20)), 'warn', 'UTF-8 außerhalb von ASCII');
  assert.equal(stufe(mit(binaer(150), Buffer.from('x'.repeat(300)))), 'warn', 'überwiegend Text');
  assert.equal(stufe(mit(binaer(2000), Buffer.from('x'.repeat(300)))), 'info', 'überwiegend binär');
  assert.equal(stufe(mit(Buffer.from('текст '.repeat(100)), Buffer.from([0xff, 0xd1]))), 'warn', 'UTF-8 mit einzelnen ungültigen Bytes');
  assert.equal(stufe(Buffer.alloc(100_000)), null);
});

test('Auszug: Steuerzeichen sind ersetzt, bei Code beginnt er kurz vor dem Token', async () => {
  const r = await pruefe({ 'a.png': mit(png(), Buffer.from('\x1b[31m' + '.'.repeat(500) + "require('platzhalter')")) });
  assert.match(r.befunde[0].auszug, /^\.{40}require\('platzhalter'\)$/);
  assert.match(r.befunde[0].warum, /contains code \(require\(\)/);
});

test('Leere Dateien, LFS-Zeiger und falsche erste Bytes bleiben bei disguise/magic-bytes', async () => {
  const lfs = Buffer.from('version https://git-lfs.github.com/spec/v1\noid sha256:0\nsize 1\n');
  const r = await pruefe({ 'leer.png': Buffer.alloc(0), 'lfs.woff2': lfs, 'falsch.jpg': mit(png(), TEXT), 'text.woff2': Buffer.from('wOF2=0;platzhalter') });
  assert.deepEqual(r.befunde.map((b) => [b.datei, b.regel]).sort(), [['falsch.jpg', 'disguise/magic-bytes'], ['text.woff2', 'disguise/magic-bytes']]);
  assert.deepEqual(r.hinweise, []);
  const weg = await pruefeDatenende([eintrag('weg.png', { status: 'removed' }), eintrag('a.svg')], { ladeBytes: async () => assert.fail('nicht laden') });
  assert.deepEqual(weg, { befunde: [], hinweise: [] });
});

test('Laden: kleine Dateien einmal, ab 256 KB ein zweites Mal bis zum Ende', async () => {
  const gross = png(chunk('IDAT', Buffer.alloc(BLOB_KOPF, 1)));
  const r = await pruefe({ 'klein.png': mit(png(), TEXT), 'gross.png': mit(gross, TEXT) });
  assert.deepEqual(r.befunde.map((b) => [b.datei, b.stufe]), [['klein.png', 'warn'], ['gross.png', 'warn']]);
  assert.deepEqual(r.abrufe, [['klein.png', BLOB_KOPF], ['gross.png', BLOB_KOPF], ['gross.png', 2 * MB + 1]]);
});

test('Laden: Ein vom allgemeinen Budget abgeschnittener Kopf gilt nicht als ganze Datei', async () => {
  const datei = mit(png(), Buffer.alloc(1000), TEXT);
  const r = await pruefe({ 'a.png': datei }, { budget: png().length + 10 });
  assert.deepEqual(r.befunde.map((b) => [b.regel, b.stufe]), [[REGEL, 'warn']]);
});

test('Grenze von 2 MB: genau 2 MB geht, darüber Hinweis; Text hinter einem frühen Ende zählt trotzdem', async () => {
  const kopf = png().length;
  const genau = png(chunk('IDAT', Buffer.alloc(2 * MB - kopf - 12, 1)));
  assert.equal(genau.length, 2 * MB);
  assert.deepEqual((await pruefe({ 'a.png': genau })).hinweise, []);
  const drueber = await pruefe({ 'a.png': png(chunk('IDAT', Buffer.alloc(2 * MB, 1))) });
  assert.deepEqual(drueber.stufen, []);
  assert.match(drueber.hinweise[0], /^End of file not checked .*\(larger than 2 MB\): a\.png$/);
  const anhang = await pruefe({ 'a.png': mit(png(), Buffer.alloc(3 * MB, 'platzhalter ')) });
  assert.deepEqual(anhang.stufen, [`${REGEL} warn`]);
  assert.match(anhang.befunde[0].warum, /at least \d+ more bytes/);
  assert.match(anhang.hinweise[0], /larger than 2 MB/);
});

test('Budget: nach 40 Dateien oder 20 MB nennt ein Hinweis jede weitere Datei, Schriften kommen zuerst', async () => {
  const bild = png(chunk('IDAT', Buffer.alloc(BLOB_KOPF, 1)));
  const viele = Object.fromEntries(Array.from({ length: 42 }, (_, i) => [`${i}.png`, bild]));
  const r = await pruefe({ ...viele, 'z.ttf': mit(FORMATE.ttf.gut, Buffer.alloc(BLOB_KOPF), TEXT) });
  assert.deepEqual(r.befunde.map((b) => [b.datei, b.stufe]), [['z.ttf', 'warn']]);
  assert.match(r.hinweise[0], /^End of file not checked for 3 .*: 39\.png, 40\.png, 41\.png$/);

  const gross = png(chunk('IDAT', Buffer.alloc(MB * 1.5, 1)));
  let summe = 0;
  const b = await pruefeDatenende(Array.from({ length: 16 }, (_, i) => eintrag(`${i}.png`)), { ladeBytes: async (d, max) => { const x = gross.subarray(0, max); summe += x.length; return x; } });
  assert.equal(summe, ENDE_GRENZEN.budget);
  assert.deepEqual(b.befunde, []);
  assert.match(b.hinweise.join('\n'), /for 3 .*20 MB in one run\): 13\.png, 14\.png, 15\.png$/);
});

test('Budget fast aufgebraucht: Reicht der Platz nicht für den Dateikopf, steht die Datei trotzdem im Hinweis', async () => {
  for (const frei of [1, 7, 8, 11, 400, 1023, 1024]) {
    const dateien = { a: png(chunk('IDAT', Buffer.alloc(5000, 1))), b: mit(png(), Buffer.alloc(3000), TEXT) };
    const grenzen = { datei: 2 * MB, budget: dateien.a.length + frei, dateien: 40 };
    const r = await pruefeDatenende([eintrag('a.png'), eintrag('b.png')], { grenzen, ladeBytes: async (d, max) => dateien[d.filename[0]].subarray(0, max) });
    assert.deepEqual(r.befunde, []);
    assert.match(r.hinweise.join(), /in one run\): b\.png$/, `${frei} Bytes frei`);
  }
});

test('Kleine Dateien werden immer geprüft und nie doppelt geladen, auch über 20 MB hinaus', async () => {
  const bild = png(chunk('IDAT', Buffer.alloc(200 * 1024, 1)));
  const viele = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`${i}.png`, bild]));
  const r = await pruefe({ ...viele, 'z.png': mit(bild, TEXT) });
  assert.deepEqual([r.befunde.map((b) => b.datei), r.hinweise, r.abrufe.length], [['z.png'], [], 121]);
});

test('Nicht ladbar: Hinweis mit Namen, kein zweiter Versuch, höchstens 30 Namen', async () => {
  let abrufe = 0;
  const r = await pruefeDateien(Array.from({ length: 35 }, (_, i) => eintrag(`${i}.png`)), { ladeBytes: async () => { abrufe++; throw new Error('weg'); } });
  assert.equal(abrufe, 35);
  assert.match(r.hinweise[0], /^End of file not checked for 35 image\(s\) or font\(s\) \(content was not loaded\): 0\.png, .*, 29\.png and 5 more$/);
  const zweites = await pruefeDatenende([eintrag('a.png')], { ladeBytes: async () => { throw new Error('weg'); } });
  assert.match(zweites.hinweise[0], /was not loaded\): a\.png$/);
});

test('Die Regel lässt sich in .schleuse.json einstellen', async () => {
  const { befunde } = await pruefe({ 'a.png': mit(png(), TEXT) });
  const { konfig } = ladeKonfig(JSON.stringify({ version: 1, rules: { [REGEL]: 'block' } }));
  assert.equal(wendeKonfigAn(befunde, wirksameKonfig(konfig)).befunde[0].stufe, 'block');
});
