// Wo endet eine Bild- oder Schriftdatei laut ihrem eigenen Aufbau? Gelesen werden nur Längen, nichts wird dekodiert oder entpackt.
// Der Inhalt ist Fremdmaterial: Jeder Zugriff ist gegen die Puffergrenze geprüft, und jede Schleife rückt mit jedem Schritt vor.

const ascii = (b, ab, n) => b.toString('latin1', ab, ab + n);

/** PNG: Chunks aus Länge, Typ, Daten und Prüfsumme bis IEND. */
function png(b) {
  if (ascii(b, 0, 8) !== '\x89PNG\r\n\x1a\n' || ascii(b, 12, 4) !== 'IHDR') return null;
  for (let p = 8; p + 12 <= b.length;) {
    const laenge = b.readUInt32BE(p);
    const typ = ascii(b, p + 4, 4);
    if (!/^[A-Za-z]{4}$/.test(typ)) return null;
    if (typ === 'IEND') return laenge === 0 ? p + 12 : null;
    p += 12 + laenge;
  }
  return null;
}

/** GIF: Kopf, Farbtabelle, dann Bilder und Erweiterungen aus Teilblöcken bis zum Trailer 0x3B. */
function gif(b) {
  if (!/^GIF8[79]a$/.test(ascii(b, 0, 6)) || b.length < 13) return null;
  const farbtabelle = (flags) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  let p = 13 + farbtabelle(b[10]);
  while (p < b.length) {
    const art = b[p];
    if (art === 0x3b) return p + 1;
    if (art === 0x21) p += 2;
    else if (art === 0x2c && p + 10 <= b.length) p += 11 + farbtabelle(b[p + 9]); // Bildkopf, Farbtabelle, LZW-Startgröße
    else return null;
    while (p < b.length && b[p] !== 0) p += 1 + b[p];
    p++; // leerer Teilblock: Ende der Kette
  }
  return null;
}

/** WebP: Die RIFF-Größe zählt ab Byte 8. */
function webp(b) {
  if (b.length < 12 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WEBP') return null;
  const ende = 8 + b.readUInt32LE(4);
  return ende >= 20 ? ende : null; // mindestens ein Chunk-Kopf
}

/** WOFF und WOFF2: Gesamtlänge im Kopf. */
function woff(b) {
  const kopf = { wOFF: 44, wOF2: 48 }[ascii(b, 0, 4)];
  if (!kopf || b.length < kopf) return null;
  const ende = b.readUInt32BE(8);
  return ende >= kopf ? ende : null;
}

/** TTF und OTF: das größte Ende aus dem Tabellenverzeichnis, auf 4 Bytes aufgefüllt. */
function sfnt(b) {
  if (!['\0\x01\0\0', 'true', 'OTTO'].includes(ascii(b, 0, 4)) || b.length < 12) return null;
  const tabellen = b.readUInt16BE(4);
  const verzeichnis = 12 + 16 * tabellen;
  if (!tabellen || verzeichnis > b.length) return null;
  let ende = verzeichnis;
  for (let p = 12; p < verzeichnis; p += 16) {
    const ab = b.readUInt32BE(p + 8);
    const laenge = b.readUInt32BE(p + 12);
    if (!laenge) continue; // leere Tabelle: Der Ort ist ohne Bedeutung
    if (ab < verzeichnis) return null;
    ende = Math.max(ende, ab + laenge);
  }
  // Manche Werkzeuge füllen die letzte Tabelle nicht auf: Dann endet die Datei bis zu 3 Bytes früher.
  return ende > b.length ? null : Math.min(b.length, Math.ceil(ende / 4) * 4);
}

/** JPEG: Segmente bis EOI. Nach SOS folgen Bilddaten ohne Länge; darin steht hinter FF nur 00 oder ein Neustart-Marker. */
function jpeg(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let p = 2;
  while (p < b.length) {
    if (b[p] !== 0xff) return null;
    while (b[p] === 0xff) p++; // Füllbytes vor dem Marker
    const marker = b[p++];
    if (marker === 0xd9) return p;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue; // ohne Länge
    if (!(marker >= 0xc0) || marker === 0xd8 || p + 2 > b.length) return null;
    const laenge = b.readUInt16BE(p);
    if (laenge < 2) return null;
    p += laenge;
    if (marker !== 0xda) continue;
    for (;;) {
      p = b.indexOf(0xff, p);
      if (p < 0) return null;
      const danach = b[p + 1];
      if (danach !== 0 && !(danach >= 0xd0 && danach <= 0xd7)) break;
      p += 2;
    }
  }
  return null;
}

const schrift = (b) => woff(b) ?? sfnt(b);
const LESER = { png, gif, webp, woff, woff2: woff, ttf: sfnt, otf: sfnt, llf: schrift, jpg: jpeg, jpeg };

/** Endungen, deren Ende sich bestimmen lässt. */
export const MIT_ENDE = new Set(Object.keys(LESER));

/** Erstes Byte hinter dem Ende laut Dateiaufbau, oder null: nicht bestimmbar (anderes Format, abgeschnitten, kaputte Länge). */
export function endeVon(ext, bytes) {
  if (!MIT_ENDE.has(ext) || !bytes) return null;
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const ende = LESER[ext](b);
  return ende !== null && ende <= b.length ? ende : null;
}
