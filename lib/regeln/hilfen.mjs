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

export const istKonfig = (pfad) => KONFIG_MUSTER.some((m) => m.test(pfad));
export const istCode = (pfad) => CODE_ENDUNGEN.has(endung(pfad));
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
// Ab 40 Zeichen gilt Weißraum als Lauf, bei einer kleineren Schwelle `padding` (erlaubt ab 20) schon ab dieser.
const LAEUFE = new Map();
const lauf = (min) => {
  const ab = Math.min(40, min);
  if (!LAEUFE.has(ab)) LAEUFE.set(ab, new RegExp(`${WEISS}{${ab},}`, 'g'));
  return LAEUFE.get(ab);
};
const FUEHREND = new RegExp(`^${WEISS}+`);

/**
 * Erster Weißraum-Lauf ab `min` Zeichen, der nicht am Zeilenanfang steht (Einrückung zählt nicht) und hinter dem noch
 * mindestens `minCode` Zeichen Code kommen. `danach` ist dieser Rest, lange Weißraum-Läufe darin auf ein Leerzeichen
 * gekürzt: Sie sind kein Code und sollen die Entropie nicht drücken. Der erste Lauf genügt, hinter ihm steht am meisten.
 */
export function fuellungInZeile(text, min, minCode) {
  const re = lauf(min);
  for (const m of text.matchAll(re)) {
    if (m.index === 0 || m[0].length < min) continue;
    const danach = text.slice(m.index + m[0].length).replace(re, ' ').trim();
    return danach.length >= minCode ? { laenge: m[0].length, danach } : null;
  }
  return null;
}

export function fuehrendeFuellung(text) {
  const m = FUEHREND.exec(text);
  return m ? m[0].length : 0;
}
