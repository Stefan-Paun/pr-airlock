// Daten hinter dem Ende: Ein Bild oder eine Schrift, an die etwas angehängt ist, das nicht mehr zum Format gehört.
// Ergänzt `disguise/magic-bytes`, das nur den Anfang der Datei beurteilt.
import { isUtf8 } from 'node:buffer';
import { befund } from '../befund.mjs';
import { endung, saeuberePfad } from '../diff.mjs';
import { endeVon, MIT_ENDE } from '../container.mjs';
import { CODE_TOKEN } from './hilfen.mjs';
import { passtMagic, pruefeTarnung } from './tarnung.mjs';

const MB = 1024 * 1024;
// Eigenes Budget: Das für Code (BLOB_BUDGET, MAX_BLOBS) bleibt unberührt.
export const ENDE_GRENZEN = { datei: 2 * MB, budget: 20 * MB, dateien: 40 };
export const REST_EGAL = 16;     // so viele Bytes außer Nullbytes sind noch Auffüllung oder ein Zeilenende
export const TEXT_MIN = 200;     // ab so vielen druckbaren Zeichen ist ein Rest Text
const NAMEN_MAX = 30;            // so viele Dateinamen nennt ein Hinweis

const REGEL = 'disguise/data-after-end';
const QUELLE = 'Lengths from the file format specifications (PNG, GIF, WebP, WOFF, WOFF2, OpenType, JPEG)';
const NICHT_DRUCKBAR = /[^\x09\x0a\x0d\x20-\x7e]/g;
const STEUERZEICHEN = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g;

/** Ordnet den Rest hinter dem Ende ein: null (Auffüllung) oder { stufe, was, text }. Nullbytes zählen nicht, so fällt auch UTF-16 auf. */
export function ordneRestEin(rest) {
  const kern = rest.filter((x) => x !== 0);
  if (kern.length <= REST_EGAL) return null;
  const roh = kern.toString('latin1');
  const stellen = CODE_TOKEN.map((t) => [roh.indexOf(t), t]).filter(([i]) => i >= 0).sort(([a], [b]) => a - b);
  if (stellen.length) return { stufe: 'warn', was: `It contains code (${stellen.slice(0, 3).map(([, t]) => t).join(' ')}).`, text: roh.slice(Math.max(0, stellen[0][0] - 40), stellen[0][0] + 400) };
  const utf8 = isUtf8(kern);
  const text = utf8 ? kern.toString('utf8') : roh;
  const druckbar = text.replace(utf8 ? STEUERZEICHEN : NICHT_DRUCKBAR, '').length;
  if (druckbar >= TEXT_MIN && druckbar * 2 > text.length) return { stufe: 'warn', was: 'It is mostly text.', text: text.slice(0, 400) };
  return { stufe: 'info', was: 'It is neither long text nor known code. Some cameras and phones add data of their own to a JPEG.', text: '' };
}

/**
 * Läuft einmal nach allen anderen Regeln über die ganze Liste, in der Reihenfolge des Aufrufers. `vorab` (Datei → Bytes) sind Dateien,
 * die für `disguise/magic-bytes` schon ganz geladen wurden; null heißt: nicht ladbar. Größere werden ein zweites Mal geladen, diesmal
 * bis zum Ende. Was sich nicht prüfen lässt, steht mit Namen in einem Hinweis.
 */
export async function pruefeDatenende(dateien, { ladeBytes, vorab = new Map(), grenzen = ENDE_GRENZEN }) {
  const befunde = [];
  const offen = new Map(); // Grund → Dateinamen
  const ungeprueft = (datei, grund) => offen.set(grund, [...(offen.get(grund) || []), saeuberePfad(datei.filename)]);
  const deckel = `more than ${grenzen.dateien} large ones or ${Math.round(grenzen.budget / MB)} MB in one run`;
  let geladen = 0; let anzahl = 0;
  for (const datei of dateien) {
    const ext = endung(datei.filename);
    if (!MIT_ENDE.has(ext) || datei.status === 'removed') continue;
    let bytes = vorab.get(datei);
    let platz = Infinity;
    if (bytes === undefined) {
      platz = grenzen.budget - geladen;
      if (anzahl >= grenzen.dateien || platz <= 0) { ungeprueft(datei, deckel); continue; }
      anzahl++;
      // Ein Byte mehr als erlaubt: So unterscheidet sich eine Datei von genau 2 MB von einer größeren.
      try { bytes = await ladeBytes(datei, Math.min(grenzen.datei + 1, platz)); } catch { bytes = null; }
      geladen += bytes?.length ?? 0;
    }
    if (bytes == null) { ungeprueft(datei, 'content could not be loaded'); continue; }
    const b = Buffer.from(bytes);
    // Leer, LFS-Zeiger oder ein anderes Format: Darum kümmert sich disguise/magic-bytes.
    if (!passtMagic(ext, b) || pruefeTarnung(datei, b).length) continue;
    const zuGross = b.length > grenzen.datei ? `larger than ${Math.round(grenzen.datei / MB)} MB` : b.length >= platz ? deckel : null;
    const ende = endeVon(ext, b);
    if (zuGross || ende === null) ungeprueft(datei, zuGross ?? 'structure damaged, cut off or unusual');
    if (ende === null) continue;
    // Liegt das Ende schon im geladenen Teil, zählen Text und Code darin. Sonst schützte es einen Anhang, möglichst groß zu sein.
    const rest = b.subarray(ende);
    const r = ordneRestEin(rest);
    if (!r || (zuGross && r.stufe === 'info')) continue;
    befunde.push(befund({ regel: REGEL, stufe: r.stufe, datei: datei.filename, text: r.text.replace(STEUERZEICHEN, '.'), quelle: QUELLE,
      warum: `By its own structure the .${ext} file ends at byte ${ende}, but ${zuGross ? 'at least ' : ''}${rest.length} more bytes follow. ${r.was}` }));
  }
  const hinweise = [...offen].map(([grund, namen]) => {
    const mehr = namen.length - NAMEN_MAX;
    return `End of file not checked for ${namen.length} image(s) or font(s) (${grund}): ${namen.slice(0, NAMEN_MAX).join(', ')}${mehr > 0 ? ` and ${mehr} more` : ''}`;
  });
  return { befunde, hinweise };
}
