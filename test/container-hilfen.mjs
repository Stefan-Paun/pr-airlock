// Baut die kleinsten Dateien, deren Aufbau stimmt. Der Inhalt ist ein Platzhalter; anzeigen lässt sich davon nichts.
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const u32le = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const t = (s) => Buffer.from(s, 'latin1');

export const chunk = (typ, daten = Buffer.alloc(0)) => Buffer.concat([u32(daten.length), t(typ), daten, u32(0)]);
export const png = (...mitte) => Buffer.concat([t('\x89PNG\r\n\x1a\n'), chunk('IHDR', Buffer.alloc(13, 1)), ...mitte, chunk('IDAT', Buffer.alloc(9, 7)), chunk('IEND')]);
export const gif = () => Buffer.concat([t('GIF89a'), Buffer.from([1, 0, 1, 0, 0x80, 0, 0]), Buffer.alloc(6, 0x3b), // Farbtabelle voller 0x3B: kein Trailer
  Buffer.from([0x21, 0xf9, 4, 0, 0, 0, 0, 0]), Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0x80]), Buffer.alloc(6, 0x3b), Buffer.from([2, 2, 0x3b, 0x3b, 0, 0x3b])]);
export const webp = () => Buffer.concat([t('RIFF'), u32le(16), t('WEBPVP8L'), u32le(4), Buffer.alloc(4, 0x2f)]);
export function woff(kopf = 'wOFF', schrift = Buffer.from([0, 1, 0, 0])) {
  const laenge = 80;
  const b = Buffer.alloc(laenge, 0);
  t(kopf).copy(b); schrift.copy(b, 4); u32(laenge).copy(b, 8); u16(1).copy(b, 12);
  b.fill(7, 60);
  return b;
}
/** Zwei Tabellen; die mit dem größten Ende steht im Verzeichnis zuerst. Die letzte ist 5 Bytes lang, also mit 3 aufgefüllt. */
export function sfnt(kopf = Buffer.from([0, 1, 0, 0]), aufgefuellt = true) {
  const b = Buffer.concat([kopf, u16(2), Buffer.alloc(6), t('glyf'), u32(0), u32(52), u32(5), t('cmap'), u32(0), u32(44), u32(8), Buffer.alloc(8, 5), Buffer.alloc(5, 6), Buffer.alloc(3)]);
  return aufgefuellt ? b : b.subarray(0, b.length - 3);
}
const segment = (marker, daten) => Buffer.concat([Buffer.from([0xff, marker]), u16(daten.length + 2), daten]);
/** Zwei Durchgänge (wie progressiv), ein Vorschaubild mit eigenem EOI in APP1, FF00 und Neustart-Marker in den Bilddaten. */
export const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe1, Buffer.from([0xff, 0xd8, 0xff, 0xd9])),
  segment(0xda, Buffer.alloc(6, 1)), Buffer.from([1, 2, 0xff, 0, 3, 0xff, 0xd0, 4]), Buffer.from([0xff]), segment(0xc4, Buffer.alloc(3, 1)),
  segment(0xda, Buffer.alloc(6, 1)), Buffer.from([5, 6, 0xff, 0xd9])]);

/** Je Endung: intakte Datei und dieselbe mit einer unsinnigen Länge. */
const mit = (b, stelle, werte) => { const k = Buffer.from(b); Buffer.from(werte).copy(k, stelle); return k; };
const VIEL = [0xff, 0xff, 0xff, 0xff];
export const FORMATE = {
  png: { gut: png(), kaputt: mit(png(), 8, VIEL) },
  gif: { gut: gif(), kaputt: mit(gif(), 21, [0xff]) },
  webp: { gut: webp(), kaputt: mit(webp(), 4, VIEL) },
  woff: { gut: woff(), kaputt: mit(woff(), 8, [1, 0, 0, 0]) },
  woff2: { gut: woff('wOF2'), kaputt: mit(woff('wOF2'), 8, [1, 0, 0, 0]) },
  ttf: { gut: sfnt(), kaputt: mit(sfnt(), 24, VIEL) },
  otf: { gut: sfnt(t('OTTO')), kaputt: mit(sfnt(t('OTTO')), 24, VIEL) },
  llf: { gut: woff(), kaputt: mit(woff(), 8, [1, 0, 0, 0]) },
  jpg: { gut: jpeg(), kaputt: mit(jpeg(), 4, [0xff, 0xff]) },
  jpeg: { gut: jpeg(), kaputt: mit(jpeg(), 4, [0, 0]) },
};
