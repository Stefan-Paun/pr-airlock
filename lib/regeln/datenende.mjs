// Daten hinter dem Ende: Ein Bild oder eine Schrift, an die etwas angehängt ist, das nicht mehr zum Format gehört.
// Ergänzt `disguise/magic-bytes`, das nur den Anfang der Datei beurteilt.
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
const PLATZ_MIN = 1024;          // mit weniger Restbudget wäre nicht einmal der Dateikopf sicher lesbar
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
  // Einzelne ungültige Bytes (auch ein am Schnitt halbiertes Zeichen) machen aus UTF-8 noch keine Binärdaten.
  const alsUtf8 = kern.toString('utf8');
  const utf8 = alsUtf8.split('\ufffd').length - 1 <= alsUtf8.length / 20;
  const text = utf8 ? alsUtf8 : roh;
  const druckbar = text.replace(utf8 ? STEUERZEICHEN : NICHT_DRUCKBAR, '').length;
  if (druckbar >= TEXT_MIN && druckbar * 2 > text.length) return { stufe: 'warn', was: 'It is mostly text.', text: text.slice(0, 400) };
  return { stufe: 'info', was: 'It is neither long text nor known code. Some cameras and phones add data of their own to a JPEG.', text: '' };
}

/**
 * Beurteilt eine geladene Datei. `abgeschnitten`: Grund, warum `bytes` nicht die ganze Datei ist, sonst null.
 * Ergebnis: { befund, grund }, beide können null sein. `grund` heißt: Das Ende ist nicht geprüft.
 */
export function pruefeEnde(datei, bytes, abgeschnitten = null) {
  const ext = endung(datei.filename);
  const b = Buffer.from(bytes);
  // Leer, LFS-Zeiger oder ein anderes Format: Darum kümmert sich disguise/magic-bytes.
  if (!MIT_ENDE.has(ext) || !passtMagic(ext, b) || pruefeTarnung(datei, b).length) return { befund: null, grund: null };
  const ende = endeVon(ext, b);
  if (ende === null) return { befund: null, grund: abgeschnitten ?? 'structure damaged, cut off or unusual' };
  // Liegt das Ende schon im geladenen Teil, zählen Text und Code darin. Sonst schützte es einen Anhang, möglichst groß zu sein.
  const rest = b.subarray(ende);
  const r = ordneRestEin(rest);
  if (!r || (abgeschnitten && r.stufe === 'info')) return { befund: null, grund: abgeschnitten };
  return { grund: abgeschnitten, befund: befund({ regel: REGEL, stufe: r.stufe, datei: datei.filename, text: r.text.replace(STEUERZEICHEN, '.'), quelle: QUELLE,
    warum: `By its own structure the .${ext} file ends at byte ${ende}, but ${abgeschnitten ? 'at least ' : ''}${rest.length} more bytes follow. ${r.was}` }) };
}

/**
 * Läuft einmal nach allen anderen Regeln über die ganze Liste, in der Reihenfolge des Aufrufers. `vorab` (Datei → Ergebnis von
 * `pruefeEnde`) sind Dateien, die für `disguise/magic-bytes` schon ganz geladen wurden; null heißt: nicht geladen. Größere werden ein
 * zweites Mal geladen, diesmal bis zum Ende. Was sich nicht prüfen lässt, steht mit Namen in einem Hinweis.
 */
export async function pruefeDatenende(dateien, { ladeBytes, vorab = new Map(), grenzen = ENDE_GRENZEN }) {
  const befunde = [];
  const offen = new Map(); // Grund → Dateinamen
  const deckel = `more than ${grenzen.dateien} large ones or ${Math.round(grenzen.budget / MB)} MB in one run`;
  let geladen = 0; let anzahl = 0;
  const lade = async (datei) => {
    const platz = grenzen.budget - geladen;
    if (anzahl >= grenzen.dateien || platz < Math.min(PLATZ_MIN, grenzen.budget)) return { befund: null, grund: deckel };
    anzahl++;
    let bytes;
    // Ein Byte mehr als erlaubt: So unterscheidet sich eine Datei von genau 2 MB von einer größeren.
    try { bytes = await ladeBytes(datei, Math.min(grenzen.datei + 1, platz)); } catch { return null; }
    if (bytes == null) return null;
    geladen += bytes.length;
    return pruefeEnde(datei, bytes, bytes.length > grenzen.datei ? `larger than ${Math.round(grenzen.datei / MB)} MB` : bytes.length >= platz ? deckel : null);
  };
  for (const datei of dateien) {
    if (!MIT_ENDE.has(endung(datei.filename)) || datei.status === 'removed') continue;
    const r = (vorab.has(datei) ? vorab.get(datei) : await lade(datei)) ?? { befund: null, grund: 'content was not loaded' };
    if (r.befund) befunde.push(r.befund);
    if (!r.grund) continue;
    if (!offen.has(r.grund)) offen.set(r.grund, []);
    offen.get(r.grund).push(saeuberePfad(datei.filename));
  }
  const hinweise = [...offen].map(([grund, namen]) => {
    const mehr = namen.length - NAMEN_MAX;
    return `End of file not checked for ${namen.length} image(s) or font(s) (${grund}): ${namen.slice(0, NAMEN_MAX).join(', ')}${mehr > 0 ? ` and ${mehr} more` : ''}`;
  });
  return { befunde, hinweise };
}
