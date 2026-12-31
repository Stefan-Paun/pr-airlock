// endeVon: das Ende einer Bild- oder Schriftdatei laut ihrem Aufbau.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { endeVon, MIT_ENDE } from '../lib/container.mjs';
import { FORMATE, png, sfnt, chunk } from './container-hilfen.mjs';

test('endeVon: jedes Format hat eine Musterdatei', () => assert.deepEqual([...MIT_ENDE].sort(), Object.keys(FORMATE).sort()));

for (const [ext, { gut, kaputt }] of Object.entries(FORMATE)) {
  test(`endeVon ${ext}: intakt, mit Rest, mit Nullbytes, abgeschnitten, unsinnige Länge`, () => {
    assert.equal(endeVon(ext, gut), gut.length, 'intakt');
    assert.equal(endeVon(ext, Buffer.concat([gut, Buffer.from('platzhalter;'.repeat(30))])), gut.length, 'Textrest');
    assert.equal(endeVon(ext, Buffer.concat([gut, Buffer.alloc(500)])), gut.length, 'Nullbytes');
    assert.equal(endeVon(ext, new Uint8Array(gut)), gut.length, 'Uint8Array');
    // Bei TTF/OTF darf die Auffüllung der letzten Tabelle fehlen; alles davor ist abgeschnitten.
    const fuell = ext === 'ttf' || ext === 'otf' ? 3 : 0;
    for (let n = 0; n < gut.length - fuell; n++) assert.equal(endeVon(ext, gut.subarray(0, n)), null, `nach ${n} Bytes abgeschnitten`);
    assert.equal(endeVon(ext, kaputt), null, 'unsinnige Länge');
  });
}

test('endeVon: Sonderfälle', () => {
  assert.equal(endeVon('png', png(chunk('tEXt', Buffer.from('IEND')))), png(chunk('tEXt', Buffer.from('IEND'))).length, 'IEND in den Daten');
  const ohneAuffuellung = sfnt(undefined, false);
  assert.equal(endeVon('ttf', ohneAuffuellung), ohneAuffuellung.length);
  const leereTabelle = sfnt(); leereTabelle.fill(0, 36, 44); // Ort 0, Länge 0
  assert.equal(endeVon('ttf', leereTabelle), leereTabelle.length);
  const imVerzeichnis = sfnt(); imVerzeichnis.writeUInt32BE(12, 36);
  assert.equal(endeVon('ttf', imVerzeichnis), null, 'Tabelle im Verzeichnis');
  const leer = png(); leer.writeUInt32BE(4, leer.length - 12);
  assert.equal(endeVon('png', Buffer.concat([leer, Buffer.alloc(4)])), null, 'IEND mit Inhalt');
  assert.equal(endeVon('png', FORMATE.gif.gut), null, 'anderes Format');
  assert.equal(endeVon('eot', FORMATE.woff.gut), null, 'nicht unterstützt');
  assert.equal(endeVon('constructor', FORMATE.png.gut), null);
  assert.equal(endeVon('png', null), null);
});

test('endeVon: 5000 zufällige Puffer, auch hinter gültigen Köpfen: keine Ausnahme, begrenzte Laufzeit', () => {
  let s = 20261231;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
  const namen = Object.keys(FORMATE);
  const start = performance.now();
  for (let i = 0; i < 5000; i++) {
    const ext = namen[i % namen.length];
    const kopf = FORMATE[ext].gut.subarray(0, Math.floor(rnd() * FORMATE[ext].gut.length));
    const rest = Buffer.from(Array.from({ length: Math.floor(rnd() * 600) }, () => Math.floor(rnd() * 256)));
    const bytes = Buffer.concat([kopf, rest]);
    const ende = endeVon(ext, bytes);
    assert.ok(ende === null || (Number.isInteger(ende) && ende > 0 && ende <= bytes.length), `${ext} ${i}`);
  }
  // Je Format 2 MB, die den Leser möglichst oft im Kreis schicken.
  for (const fuell of [0x00, 0x01, 0x21, 0xff]) for (const ext of namen) endeVon(ext, Buffer.concat([FORMATE[ext].gut.subarray(0, -4), Buffer.alloc(2 * 1024 * 1024, fuell)]));
  assert.ok(performance.now() - start < 10_000);
});
