// Strukturregeln: erkennen angehängte Payloads an ihrer Form, nicht an rotierbaren Markern.
// Vermessen an echten PolinRider-PRs (Nov 2026): 500–2000 Leerzeichen Abstand, eine Zeile mit
// 5 000–22 000 Zeichen, Entropie ≈ 5,5, meist Code-Token wie fromCharCode/split/join oder eval/atob.
import { befund } from '../befund.mjs';
import { istKonfig, istCode, istProsa, istGeneriert, codeToken, entropie, fuellungInZeile, GEGENGEWICHT, WEISS_ALLE } from './hilfen.mjs';

export const SCHWELLEN = { padding: 120, leading: 200, minCode: 200, hugeLine: 1500, entropy: 4.3, tokenMin: 2 };
const QUELLE = 'OpenSourceMalware PolinRider dossier; own measurements on PR diffs, 2026-11-01';

// Versions-Tag, den jede bekannte Variante setzt: global['!']='8-270-2', global.o='5-3-235-du', global.i='A10-*1_3191', global["_V"]="8-st12", global["!"]="10".
// Schlüssel höchstens 2 Zeichen, Wert sieht nach Versionsnummer aus – `global.TZ = 'UTC'` in einem Test-Setup fällt nicht darunter.
// globalThis ist in Node dasselbe Objekt, und Backticks sind so gut wie Anführungszeichen (\x60 = Backtick).
const GLOBAL_FELD = String.raw`\bglobal(?:This)?\s*(?:\.\w{1,2}|\[\s*(?:'[^']{1,2}'|"[^"]{1,2}"|\x60[^\x60]{1,2}\x60)\s*\])\s*=\s*`;
export const GLOBAL_TAG = new RegExp(GLOBAL_FELD + String.raw`(['"\x60])[A-Za-z]?\d{1,4}(?:[-_*][\w*]{1,12}){0,4}\1`);
// Der ESM-Rückweg zu CommonJS, den die Payloads brauchen: global['r']=require / global.m=module. Danach endet die Anweisung, auch ohne Semikolon am Zeilenende.
export const GLOBAL_SHIM = new RegExp(GLOBAL_FELD + String.raw`(?:require|module)\b\s*(?:[;,)}]|\/[/*]|$)`);

const zeigToken = (token) => (token.length ? ` (${token.slice(0, 3).join(', ')})` : '');

export function pruefeAnhang(datei, added, schwellen = SCHWELLEN) {
  const S = { ...SCHWELLEN, ...schwellen };
  const out = [];
  const pfad = datei.filename;
  const code = istCode(pfad);
  const prosa = istProsa(pfad);
  const konfig = istKonfig(pfad);
  const generiert = istGeneriert(pfad);
  // In gebauten Dateien zählt nur Weißraum am Stück in einer Zeile. Ein Kasten aus Zeichen („│   │“) in einem einzeiligen Bündel sähe sonst
  // aus wie eine unterbrochene Füllung, und verstecken müsste sich Code dort ohnehin nicht.
  const gegengewicht = generiert ? Infinity : GEGENGEWICHT;
  const verteilt = []; // Zeilen mit Füllung und zu wenig Code dahinter: einzeln kein Befund, zusammen vielleicht doch
  let davor = 0; let leer = 0; let naechste = null; // Weißraum und Leerzeilen direkt vor der Zeile
  for (const { zeile, text } of added) {
    if (zeile !== naechste) davor = leer = 0; // neuer Abschnitt im Diff
    naechste = zeile + 1;
    if (!text.trim()) { if (!generiert) { davor += text.length + 1; leer++; } continue; }
    const f = text.length + davor < S.padding ? null : fuellungInZeile(text, S, { davor, gegengewicht });
    const leerzeilen = leer;
    davor = leer = 0;

    // 1) Weißraum, dahinter Code: die Signatur der Kampagne. Gilt in jeder Datei, auch in dist/ und .min.js.
    if (f && f.danach.length >= S.minCode) {
      const token = codeToken(prosa ? f.danach : text);
      if (token.length || (!prosa && entropie(f.danach) >= S.entropy)) {
        const wo = !f.amAnfang ? `Code hidden behind ${f.laenge} whitespace characters inside a line${token.length ? zeigToken(token) : ', no known tokens but high entropy'}. This is how PolinRider appends its loader to config files.`
          : `${leerzeilen ? `${f.laenge} whitespace characters in front of the line (${leerzeilen} empty lines included)` : `Line starts with ${f.laenge} whitespace characters`}, followed by ${f.danach.length} characters of code${zeigToken(token)}. Typical off-screen injection.`;
        out.push(befund({ regel: 'appended/padding', stufe: token.length && !prosa ? 'block' : 'warn', datei: pfad, zeile, text: f.danach, warum: wo, quelle: QUELLE }));
        continue;
      }
    } else if (f?.danach && !generiert) verteilt.push({ zeile, danach: f.danach });
    if (!code) continue;

    // 2) Riesenzeile mit Ausführungs-Token – nicht in generierten/gepackten Dateien
    const kern = text.trim();
    const token = text.length >= S.hugeLine || text.includes('global') ? codeToken(text) : [];
    const dicht = !generiert && text.length >= S.hugeLine ? kern.replace(WEISS_ALLE, '') : ''; // Füllung soll die Entropie nicht drücken
    if (dicht.length >= S.hugeLine && token.length >= S.tokenMin && entropie(dicht) >= S.entropy) {
      out.push(befund({ regel: 'appended/huge-line', stufe: konfig ? 'block' : 'warn', datei: pfad, zeile, text: kern,
        warum: `One line with ${kern.length} characters, entropy ${entropie(dicht).toFixed(1)}, contains ${token.slice(0, 4).join(', ')}. ${konfig ? 'This does not belong in a config file.' : 'Obfuscated code outside dist/ and .min files.'}`, quelle: QUELLE }));
      continue;
    }
    // 3) Versions-Tag oder CommonJS-Shim
    if (text.includes('global') && (GLOBAL_TAG.test(text) || GLOBAL_SHIM.test(text))) {
      const stark = konfig || token.length >= 1 || kern.length > 300;
      out.push(befund({ regel: 'appended/global-tag', stufe: stark ? 'block' : 'warn', datei: pfad, zeile, text: kern,
        warum: GLOBAL_SHIM.test(text) ? 'global[…]=require/module: the way back to CommonJS that PolinRider loaders set in ESM files.' : 'Version tag of the form global.x=\'8-270-2\': every known PolinRider variant marks its injection this way.', quelle: QUELLE }));
    }
  }
  // 4) Dieselbe Füllung, der Code dahinter auf mehrere Zeilen verteilt. Nur mit Token: Rechtsbündige Kommentare sehen sonst genauso aus.
  const summe = verteilt.map((v) => v.danach).join('\n');
  const token = summe.length >= S.minCode ? codeToken(summe) : [];
  if (token.length) {
    out.push(befund({ regel: 'appended/padding', stufe: prosa ? 'warn' : 'block', datei: pfad, zeile: verteilt[0].zeile, text: summe,
      warum: `Code spread over ${verteilt.length} ${verteilt.length === 1 ? 'line' : 'lines'}, each one pushed out of view by whitespace${zeigToken(token)}. Typical off-screen injection, split into pieces.`, quelle: QUELLE }));
  }
  return out;
}
