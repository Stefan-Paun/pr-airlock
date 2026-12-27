// Strukturregeln: erkennen angehängte Payloads an ihrer Form, nicht an rotierbaren Markern.
// Vermessen an echten PolinRider-PRs (Nov 2026): 500–2000 Leerzeichen Abstand, eine Zeile mit
// 5 000–22 000 Zeichen, Entropie ≈ 5,5, meist Code-Token wie fromCharCode/split/join oder eval/atob.
import { befund } from '../befund.mjs';
import { istKonfig, istCode, istGeneriert, codeToken, entropie, fuellungInZeile, fuehrendeFuellung, WEISS_ALLE } from './hilfen.mjs';

export const SCHWELLEN = { padding: 120, leading: 200, minCode: 200, hugeLine: 1500, entropy: 4.3, tokenMin: 2 };
const QUELLE = 'OpenSourceMalware PolinRider dossier; own measurements on PR diffs, 2026-11-01';

// Versions-Tag, den jede bekannte Variante setzt: global['!']='8-270-2', global.o='5-3-235-du', global.i='A10-*1_3191', global["_V"]="8-st12", global["!"]="10".
// Schlüssel höchstens 2 Zeichen, Wert sieht nach Versionsnummer aus – `global.TZ = 'UTC'` in einem Test-Setup fällt nicht darunter.
// globalThis ist in Node dasselbe Objekt, und Backticks sind so gut wie Anführungszeichen (\x60 = Backtick).
const GLOBAL_FELD = String.raw`\bglobal(?:This)?\s*(?:\.\w{1,2}|\[\s*(?:'[^']{1,2}'|"[^"]{1,2}"|\x60[^\x60]{1,2}\x60)\s*\])\s*=\s*`;
export const GLOBAL_TAG = new RegExp(GLOBAL_FELD + String.raw`(['"\x60])[A-Za-z]?\d{1,4}(?:[-_*][\w*]{1,12}){0,4}\1`);
// Der ESM-Rückweg zu CommonJS, den die Payloads brauchen: global['r']=require / global.m=module. Danach endet die Anweisung, auch ohne Semikolon am Zeilenende.
export const GLOBAL_SHIM = new RegExp(GLOBAL_FELD + String.raw`(?:require|module)\b\s*(?:[;,)}]|\/[/*]|$)`);

export function pruefeAnhang(datei, added, schwellen = SCHWELLEN) {
  const S = { ...SCHWELLEN, ...schwellen };
  const out = [];
  const pfad = datei.filename;
  if (!istCode(pfad)) return out;
  const konfig = istKonfig(pfad);
  const generiert = istGeneriert(pfad);
  const mindest = S.padding + S.minCode;
  for (const { zeile, text } of added) {
    if (text.length < mindest && !text.includes('global')) continue; // kann keine Regel treffen
    const token = codeToken(text);
    const f = fuellungInZeile(text, S.padding, S.minCode);
    const kern = text.trim();

    // 1) Füllung mitten in der Zeile, dahinter Code – die Signatur der Kampagne, gilt auch in dist/ und .min.js
    if (f) {
      const stark = token.length >= 1 || entropie(f.danach) >= S.entropy;
      if (stark) {
        out.push(befund({ regel: 'appended/padding', stufe: token.length ? 'block' : 'warn', datei: pfad, zeile, text: f.danach,
          warum: `Code hidden behind ${f.laenge} whitespace characters inside a line${token.length ? ` (${token.slice(0, 3).join(', ')})` : ', no known tokens but high entropy'}. This is how PolinRider appends its loader to config files.`, quelle: QUELLE }));
        continue;
      }
    }
    // 2) Zeile beginnt mit sehr viel Weißraum, dahinter ein langer Code-Block
    const fuehrend = fuehrendeFuellung(text);
    if (fuehrend >= S.leading && kern.length >= S.minCode && (token.length >= 1 || entropie(kern) >= S.entropy)) {
      out.push(befund({ regel: 'appended/padding', stufe: token.length ? 'block' : 'warn', datei: pfad, zeile, text: kern,
        warum: `Line starts with ${fuehrend} whitespace characters, followed by ${kern.length} characters of code${token.length ? ` (${token.slice(0, 3).join(', ')})` : ''}. Typical off-screen injection.`, quelle: QUELLE }));
      continue;
    }
    // 3) Riesenzeile mit Ausführungs-Token – nicht in generierten/gepackten Dateien
    const dicht = kern.replace(WEISS_ALLE, ''); // Füllung soll die Entropie nicht drücken
    if (!generiert && dicht.length >= S.hugeLine && token.length >= S.tokenMin && entropie(dicht) >= S.entropy) {
      out.push(befund({ regel: 'appended/huge-line', stufe: konfig ? 'block' : 'warn', datei: pfad, zeile, text: kern,
        warum: `One line with ${kern.length} characters, entropy ${entropie(dicht).toFixed(1)}, contains ${token.slice(0, 4).join(', ')}. ${konfig ? 'This does not belong in a config file.' : 'Obfuscated code outside dist/ and .min files.'}`, quelle: QUELLE }));
      continue;
    }
    // 4) Versions-Tag oder CommonJS-Shim
    if (GLOBAL_TAG.test(text) || GLOBAL_SHIM.test(text)) {
      const stark = konfig || token.length >= 1 || kern.length > 300;
      out.push(befund({ regel: 'appended/global-tag', stufe: stark ? 'block' : 'warn', datei: pfad, zeile, text: kern,
        warum: GLOBAL_SHIM.test(text) ? 'global[…]=require/module: the way back to CommonJS that PolinRider loaders set in ESM files.' : 'Version tag of the form global.x=\'8-270-2\': every known PolinRider variant marks its injection this way.', quelle: QUELLE }));
    }
  }
  return out;
}
