// Binär-Tarnung: eine „Font“ oder ein „Bild“, dessen erste Bytes nicht zur Endung passen, ist Code im Kostüm.
import { befund } from '../befund.mjs';
import { endung } from '../diff.mjs';
import { istCode } from './hilfen.mjs';

const QUELLE = 'OpenSourceMalware: fa-solid-400.woff2 variant (142 repositories, July 2026); magic bytes from the file format specifications';

// Hex-Präfixe, mit denen eine Datei dieser Endung beginnen muss (mehrere Alternativen erlaubt).
export const MAGIC = {
  woff: ['774f4646'], woff2: ['774f4632'], ttf: ['00010000', '74727565'], otf: ['4f54544f', '00010000'],
  png: ['89504e470d0a1a0a'], jpg: ['ffd8ff'], jpeg: ['ffd8ff'], gif: ['474946383761', '474946383961'],
  webp: ['52494646'], ico: ['00000100'], pdf: ['25504446'], zip: ['504b0304', '504b0506'], gz: ['1f8b'],
  wasm: ['0061736d'], mp3: ['494433', 'fffb', 'fffa', 'fff3', 'fff2'], mp4: null, svg: null,
  // Kein Schriftformat, das wir kennen: Laut CSA (29.11.2026) tarnt PolinRider damit Loader. Erlaubt ist jeder echte Schrift-Kopf.
  llf: ['774f4646', '774f4632', '00010000', '74727565', '4f54544f'],
  eot: ['4c50'], // steht an Byte 34, siehe passtMagic
};

export function hexKopf(bytes, n = 16) {
  return Buffer.from(bytes).subarray(0, n).toString('hex');
}

export function passtMagic(ext, bytes) {
  const erwartet = MAGIC[ext];
  if (!erwartet) return null; // unbekannt oder absichtlich nicht geprüft
  const kopf = hexKopf(bytes);
  if (ext === 'webp') return kopf.startsWith('52494646') && kopf.slice(16, 24) === '57454250';
  if (ext === 'eot') return Buffer.from(bytes).subarray(34, 36).toString('hex') === '4c50';
  return erwartet.some((p) => kopf.startsWith(p));
}

// wOFF, wOF2, true, OTTO, GIF89a und ID3 sind druckbar und zugleich gültige JavaScript-Namen: „wOF2=0;…“ ist lauffähiger Text.
// Echte Dateien haben gleich danach Binärfelder. Schriften: WOFF nennt den Schrifttyp und dann die Dateigröße (32 Bit, das
// erste Byte also klein), TTF und OTF die Tabellenzahl (16 Bit, erstes Byte 0).
const SCHRIFT_KOPF = /^(?:wOF[F2](?:\0\x01\0\0|OTTO|true|typ1|ttcf)[\0-\x08]|(?:true|OTTO)\0)/;
const SCHRIFT_SIGNATUR = /^(?:wOF[F2]|true|OTTO)/;
// GIF, MP3 und WebP: Nach der Signatur stehen Breite, ID3-Version oder Dateigröße. Beginnt dort stattdessen ein Kommentar oder eine
// Zuweisung („GIF89a/*“, „ID3="“), ist die Datei zugleich Skript, auch mit Nullbytes im Kommentar. Ein echtes GIF müsste dafür
// mindestens 8.200 Pixel breit sein; ID3 kennt nur die Versionen 2 bis 4, und eine RIFF-Größe ist immer gerade.
const WEITER_ALS_SKRIPT = /^(?:GIF8[79]a|ID3|RIFF)(?:\/[*\/]|=[\x20-\x7e\x80-\xff])/;
const nurText = (kopf) => !kopf.includes(0) && /^[\x09\x0a\x0d\x20-\x7e\x80-\xff]*$/.test(kopf.toString('latin1'));

/** Passt nur die Signatur, der Rest aber nicht? PDF ist ausgenommen, es darf ganz aus Text bestehen. */
function nurSignatur(ext, kopf) {
  if (ext === 'pdf' || kopf.length <= 8) return false;
  const text = kopf.toString('latin1');
  return nurText(kopf) || WEITER_ALS_SKRIPT.test(text) || (SCHRIFT_SIGNATUR.test(text) && !SCHRIFT_KOPF.test(text));
}

const CODE_IM_BINAER = /\b(?:eval|Function|require|fromCharCode|child_process|global\s*[.[])\b/;

/** `bytes` sind die ersten Bytes der Datei (aus dem Blob); null, wenn nicht ladbar. */
export function pruefeTarnung(datei, bytes) {
  const out = [];
  const pfad = datei.filename;
  const ext = endung(pfad);
  if (!(ext in MAGIC) || bytes == null) return out;
  // Leere Dateien und Git-LFS-Zeiger sind Text, aber kein Angriff.
  if (bytes.length === 0 || Buffer.from(bytes).subarray(0, 40).toString('latin1').startsWith('version https://git-lfs.github.com/spec/')) return out;
  const ok = passtMagic(ext, bytes);
  const kopf = Buffer.from(bytes).subarray(0, 400);
  const getarnt = ok === true && nurSignatur(ext, kopf);
  if (ok === false || getarnt) {
    const text = kopf.toString('latin1');
    const andereEndung = Object.keys(MAGIC).find((k) => k !== ext && MAGIC[k] && passtMagic(k, bytes));
    const istText = nurText(kopf);
    // Bild im falschen Kostüm (PNG als .ico/.jpg) ist schlampig, aber kein Angriff → warn. Text/JS in einer Font ist einer → block.
    const stufe = getarnt || istText || CODE_IM_BINAER.test(text) ? 'block' : 'warn';
    const sieht = CODE_IM_BINAER.test(text) ? 'The content looks like JavaScript.' : istText ? 'The content is text, not a binary file.' : getarnt ? `A real ${SCHRIFT_SIGNATUR.test(text) ? 'font' : 'file of this kind'} has binary fields there.` : andereEndung ? `The content looks like .${andereEndung}.` : 'The content does not start like any known file type.';
    const anfang = getarnt ? `File is named .${ext} and starts with the signature of that format, but what follows does not fit it.`
      : `File is named .${ext} but starts with ${hexKopf(bytes, 8)} instead of ${MAGIC[ext].join('/')}${ext === 'eot' ? ' at byte 34' : ''}.`;
    out.push(befund({ regel: 'disguise/magic-bytes', stufe, datei: pfad, text: text.replace(/[^\x20-\x7e]/g, '.'),
      warum: `${anfang} ${sieht}${stufe === 'block' ? ' PolinRider ships loaders as fa-solid-400.woff2.' : ''}`, quelle: QUELLE }));
  }
  return out;
}

// Zeichen, die Editoren und Diff-Ansichten nicht oder nur als Kästchen zeigen: Variation Selectors, Tags, Private Use Area,
// Nullbreiten-Zeichen, Hangul-Füller. Einzeln normal (Emoji, Persisch, Icon-Fonts), in langen Läufen tragen sie versteckte Daten.
const UNSICHTBAR = /[\u00ad\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2060-\u2064\u206a-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ue000-\uf8ff\u{e0000}-\u{e0fff}\u{f0000}-\u{10ffff}]{16,}/gu;
export const UNSICHTBAR_MIN = 16; // die längste übliche Folge ist die Schottland-Flagge mit 6 Tag-Zeichen

export function pruefeUnsichtbar(datei, added) {
  for (const { zeile, text } of added) {
    if (text.length < UNSICHTBAR_MIN) continue;
    let laenge = 0; let erstes = '';
    for (const m of text.matchAll(UNSICHTBAR)) { const n = [...m[0]].length; if (n > laenge) { laenge = n; erstes = m[0].codePointAt(0).toString(16).toUpperCase(); } }
    if (!laenge) continue;
    return [befund({ regel: 'disguise/invisible', stufe: 'warn', datei: datei.filename, zeile, text: text.replace(UNSICHTBAR, (t) => `[${[...t].length} invisible characters]`),
      warum: `${laenge} invisible characters in a row (starting with U+${erstes}). Glassworm hides code this way in strings that look empty.`, quelle: 'Aikido: Glassworm Is Back (2026-03-13)' })];
  }
  return [];
}

// Loader, der seine nächste Stufe aus einer Blockchain-Transaktion holt. Erst alle drei Teile zusammen sind auffällig.
const KETTE_LESEN = /\beth_getTransactionByHash\b|\beth_getBlockByNumber\b|\bgetAddressTransactions\b/;
const HEX_ZU_TEXT = /\bfromhex\s*\(|\bunhexlify\s*\(|['"]hex['"]\s*\)/;
const STARTEN = /\bsubprocess\b|\bchild_process\b|\bos\.system\s*\(|(?<![.\w])(?:eval|exec|Function)\s*\(/;

export function pruefeKettenLader(datei, added) {
  if (!istCode(datei.filename)) return [];
  const text = added.map((a) => a.text).join('\n');
  if (![KETTE_LESEN, HEX_ZU_TEXT, STARTEN].every((r) => r.test(text))) return [];
  const stelle = added.find((a) => KETTE_LESEN.test(a.text));
  return [befund({ regel: 'disguise/chain-loader', stufe: 'warn', datei: datei.filename, zeile: stelle.zeile, text: stelle.text,
    warum: 'Reads a blockchain transaction, decodes hex to text and starts code or a program. The Python loader of PolinRider has this shape (e.g. in conftest.py).', quelle: 'SafeDep: PolinRider moves to Python (2026-11-24)' })];
}

// Textdatei mit einem großen Base64-Block: oft eingebetteter Payload, manchmal nur ein Data-URL-Bild → warn.
// Linearer Scan statt Regex: auf 1-MB-Zeilen mit vielen fast-langen Läufen wird eine Regex quadratisch.
export function laengsterBase64Lauf(text, min = 2000) {
  let start = 0; let best = { laenge: 0, start: 0 };
  const n = text.length;
  for (let i = 0; i <= n; i++) {
    const c = i < n ? text.charCodeAt(i) : 0;
    if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 43 || c === 47) continue;
    if (i - start > best.laenge) best = { laenge: i - start, start };
    start = i + 1;
  }
  return best.laenge >= min ? text.slice(best.start, best.start + best.laenge) : null;
}

export function pruefeBase64(datei, added, min = 2000) {
  const out = [];
  const pfad = datei.filename;
  if (/\.(?:svg|md|json|lock|map|snap|css)$/i.test(pfad)) return out;
  for (const { zeile, text } of added) {
    if (text.length < min) continue; // ein Lauf dieser Länge passt in keine kürzere Zeile
    const lauf = laengsterBase64Lauf(text, min);
    if (lauf && !/data:image\//.test(text)) {
      out.push(befund({ regel: 'disguise/base64-block', stufe: 'warn', datei: pfad, zeile, text: lauf,
        warum: `Base64 block of ${lauf.length} characters in a source file. Check what is inside (atob/Buffer.from nearby?).`, quelle: 'Common payload packaging' }));
      break;
    }
  }
  return out;
}
