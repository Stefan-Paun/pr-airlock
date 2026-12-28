import { endung, dateiname } from '../diff.mjs';

// Dateien, in die PolinRider und Verwandte bevorzugt injizieren: alles, was Build-Werkzeuge automatisch laden.
export const KONFIG_MUSTER = [/\.config\.(?:m?js|cjs|ts|mts|cts)$/i, /(?:^|\/)(?:seed|migrate)\.(?:[mc]?js|ts)$/i, /(?:^|\/)(?:truffle|hardhat|gulpfile|gruntfile|webpack\.[\w.]*|rollup\.[\w.]*|vite\.[\w.]*|babel\.[\w.]*|jest\.[\w.]*|metro\.[\w.]*)\.(?:[mc]?js|ts)$/i,
  /(?:^|\/)\.[\w-]+rc\.[mc]?[jt]s$/i, /\.conf\.[mc]?[jt]s$/i, /(?:^|\/)\.pnpmfile\.[mc]?js$/i];
// Alles, worin ausführbarer oder eingebetteter Code stehen kann.
export const CODE_ENDUNGEN = new Set(['js', 'mjs', 'cjs', 'ts', 'mts', 'cts', 'jsx', 'tsx', 'vue', 'svelte', 'astro', 'html', 'htm', 'json', 'yml', 'yaml', 'sh', 'bash', 'zsh', 'ps1', 'bat', 'cmd', 'py', 'rb', 'php']);
// Generierte oder gepackte Dateien: lange Zeilen sind dort normal → nur die Riesenzeilen-Regel setzt aus, Füllung und Marker gelten weiter.
export const GENERIERT = [/[-.]min\.(?:m?js|css)$/i, /\.map$/i, /(?:^|\/)(?:dist|out|vendor|\.next|node_modules)\//i, /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/i, /\.bundle\.js$/i, /\.snap$/i];

// build/ ist mal Ausgabe, mal der Ordner für handgeschriebene Build-Skripte: Eine Konfig-Datei darin gilt nicht als generiert.
const BUILD = /(?:^|\/)build\//i;

// Prosa und Daten: Aufgefüllte Tabellenspalten sind dort normal, deshalb urteilt die Füllungs-Regel hier milder.
const PROSA_ENDUNGEN = new Set(['md', 'mdx', 'markdown', 'rst', 'adoc', 'txt', 'csv', 'tsv', 'log', 'snap', 'svg', 'po', 'pot', 'tex', 'map', 'lock']);

export const istKonfig = (pfad) => KONFIG_MUSTER.some((m) => m.test(pfad));
export const istCode = (pfad) => CODE_ENDUNGEN.has(endung(pfad));
export const istProsa = (pfad) => PROSA_ENDUNGEN.has(endung(pfad));
export const istGeneriert = (pfad) => GENERIERT.some((m) => m.test(pfad)) || (BUILD.test(pfad) && !istKonfig(pfad));
export { endung, dateiname };

// Token, ohne die ein funktionierender Entschlüssler-plus-Ausführer kaum auskommt.
export const CODE_TOKEN = ['eval(', 'Function(', 'fromCharCode', 'charCodeAt', 'child_process', 'spawn(', 'exec(', 'atob(', 'Buffer.from(', 'require(', 'import(', 'String.prototype', 'constructor(', 'XMLHttpRequest', 'fetch(', 'https.get', 'http.get', '.split(', '.join(', 'unescape(', 'decodeURIComponent(', 'WScript', 'Invoke-Expression', 'subprocess'];

export function codeToken(text) {
  return CODE_TOKEN.filter((t) => text.includes(t));
}

export function entropie(text) {
  if (!text) return 0;
  const z = new Map();
  for (const ch of text) z.set(ch, (z.get(ch) || 0) + 1);
  let e = 0;
  for (const n of z.values()) { const p = n / text.length; e -= p * Math.log2(p); }
  return e;
}

// Alles, was JavaScript als Whitespace zählt – NBSP, Em-Space, ideographisches Leerzeichen, BOM – nicht nur Leerzeichen und Tab.
export const WEISS = '[ \\t\\u000b\\u000c\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]';
export const WEISS_ALLE = new RegExp(WEISS, 'g');
const WEISS_MEHRERE = new RegExp(`${WEISS}{2,}`, 'g');
const WEISS_EINES = new RegExp(WEISS);
const istWeiss = (c) => c === 32 || c === 9 || ((c === 11 || c === 12 || c >= 160) && WEISS_EINES.test(String.fromCharCode(c)));

// So viel wiegt ein anderes Zeichen gegen eines aus Weißraum. In normalem Code stehen zwischen zwei Lücken mehr Zeichen, als die Lücken
// wettmachen: In allen Dateien der 500 Feldtest-PRs kommen nur Tabellen in Markdown auf einen Abstand von 120.
export const GEGENGEWICHT = 2;

/**
 * Füllung in einer Zeile: Weißraum, der den Rest aus dem Bild schiebt. Gezählt wird ein Abstand: Weißraum +1, jedes andere Zeichen
 * −`gegengewicht`, nie unter 0. So beendet ein eingestreutes ; oder ein kurzer Kommentar die Füllung nicht (mit Infinity schon: Dann
 * zählt nur Weißraum am Stück). Ab `padding` gilt sie.
 * Am Zeilenanfang ist Weißraum normal (Einrückung): Dort zählt er erst ab `leading`, samt den Leerzeilen davor (`davor` Zeichen). Ist er
 * kürzer und geht die Füllung dahinter weiter, zählt davon nur, was über den Unterschied der beiden Schwellen hinausgeht.
 * Ergebnis: null oder { laenge, amAnfang, danach }. `danach` ist der Rest der Zeile. Weißraum darin ist gekürzt: Er ist kein Code und soll
 * die Entropie nicht drücken.
 */
export function fuellungInZeile(text, { padding, leading }, { davor = 0, gegengewicht = GEGENGEWICHT } = {}) {
  let i = 0;
  while (istWeiss(text.charCodeAt(i))) i++;
  const vorn = davor + i;
  const fund = (ab, laenge, amAnfang) => ({ laenge, amAnfang, danach: text.slice(ab).replace(WEISS_MEHRERE, ' ').trim() });
  if (vorn >= leading) return fund(i, vorn, true);
  let abstand = Math.max(0, vorn - Math.max(0, leading - padding));
  let weiss = abstand ? vorn : 0;
  for (; i < text.length; i++) {
    if (!istWeiss(text.charCodeAt(i))) { abstand -= gegengewicht; if (abstand <= 0) abstand = weiss = 0; continue; }
    abstand++; weiss++;
    if (abstand < padding) continue;
    while (istWeiss(text.charCodeAt(i + 1))) { i++; weiss++; }
    return fund(i + 1, weiss, false);
  }
  return null;
}
