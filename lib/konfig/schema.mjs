// Strenge Prüfung von .schleuse.json: unbekannte Felder, Kennungen, Muster und Werte sind Fehler mit Feld, Wert und Vorschlag.
import { REGEL_IDS, FAMILIEN, GESCHUETZT, familieVon } from './regelliste.mjs';
import { STUFEN } from '../befund.mjs';
import { pruefeMuster } from './muster.mjs';
import { SCHWELLEN } from '../regeln/anhang.mjs';
import { ALTE_REGELN, ALTE_STUFEN, ALTE_SCHWELLEN, ALTE_FELDER, ALTE_AUSNAHME_FELDER, neuerName } from './alte-namen.mjs';

export const SCHEMA_VERSION = 1;
export const MAX_BYTES = 64 * 1024;
export const MAX_AUSNAHMEN = 200;
export const MIN_GRUND = 8;
export const STUFEN_KONFIG = ['off', 'info', 'warn', 'block'];
export const RANG = { off: 0, info: 1, warn: 2, block: 3 };

// Alle Schwellen, die Regeln heute als Konstanten haben. Höher = lockerer. Grenzen verhindern Unsinn wie 0 oder 1e12.
export const STANDARD_SCHWELLEN = { ...SCHWELLEN, base64Min: 2000 };
export const SCHWELLEN_GRENZEN = {
  padding: [20, 10000, true], leading: [20, 10000, true], minCode: [20, 100000, true],
  hugeLine: [200, 1000000, true], entropy: [1, 8, false], tokenMin: [1, 10, true], base64Min: [200, 1000000, true],
};

const FELDER = ['version', 'rules', 'exceptions', 'thresholds', 'failOn'];
const AUSNAHME_FELDER = ['path', 'rule', 'reason'];

function abstand(a, b) {
  const m = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) m[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return m[a.length][b.length];
}

export function vorschlag(wert, kandidaten) {
  const w = String(wert).toLowerCase();
  let best = null; let bestD = Infinity;
  for (const k of kandidaten) { const d = abstand(w, k.toLowerCase()); if (d < bestD) { best = k; bestD = d; } }
  return best !== null && bestD <= Math.max(2, Math.floor(best.length / 4)) ? best : null;
}

const zeig = (v) => { const s = typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v) ?? String(v); return s.length > 80 ? s.slice(0, 79) + '…' : s; };
// Dieselben Zeichen wie in saeubere() (lib/diff.mjs), aber als ? sichtbar gemacht: Sonst sieht ein falscher Feldname in der Meldung richtig aus.
const sauber = (s) => String(s).replace(/[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '?');

/** Ist `schluessel` eine Familie (`x/*`)? Gibt den Familiennamen zurück. */
export const alsFamilie = (k) => (/^[a-z-]+\/\*$/.test(k) ? k.slice(0, -2) : null);

/** Gilt die Regel-Angabe (Kennung oder `familie/*`) für diese konkrete Kennung? */
export const regelPasst = (angabe, id) => (alsFamilie(angabe) ? familieVon(id) === alsFamilie(angabe) : angabe === id);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Tippfehler-Hinweis: sucht unter neuen und alten Namen und nennt immer den neuen. */
function meintest(wert, neue, alte) {
  const v = typeof wert === 'string' ? vorschlag(wert, [...neue, ...alte.keys()]) : null;
  return v && `did you mean "${neuerName(alte, v)}"?`;
}

/**
 * Prüft ein geparstes Objekt. Ergebnis: { konfig, fehler, hinweise }; bei Fehlern ist konfig null.
 * Fehler: { feld, wert, meldung, vorschlag }. `feld` nennt den Namen, der in der Datei steht; `konfig` enthält nur neue Namen.
 */
export function pruefeKonfig(roh) {
  const fehler = [];
  const hinweise = [];
  const err = (feld, wert, meldung, vor = null) => fehler.push({ feld: sauber(feld), wert: sauber(zeig(wert)), meldung, vorschlag: vor });
  if (!isObj(roh)) { err('(file)', roh, 'The top level must be a JSON object'); return { konfig: null, fehler, hinweise }; }

  // Alter und neuer Name für dasselbe nebeneinander: welcher gilt, wäre geraten. Also ein Fehler.
  const eintraege = (obj, praefix, alte) => {
    const m = new Map();
    for (const k of Object.keys(obj)) {
      const neu = neuerName(alte, k);
      if (m.has(neu)) err(`${praefix}${k}`, obj[k], `Same entry as "${sauber(m.get(neu).name)}" (old and new name); keep one of them`);
      else m.set(neu, { name: k, feld: `${praefix}${k}`, wert: obj[k] });
    }
    return m;
  };

  const oben = eintraege(roh, '', ALTE_FELDER);
  for (const [k, e] of oben) if (!FELDER.includes(k)) err(e.feld, e.wert, 'Unknown field', meintest(k, FELDER, ALTE_FELDER));
  if (roh.version === undefined) err('version', undefined, `Required field; currently ${SCHEMA_VERSION}`);
  else if (roh.version !== SCHEMA_VERSION) err('version', roh.version, `Unsupported schema version (expected ${SCHEMA_VERSION})`);

  const alleAngaben = [...REGEL_IDS, ...FAMILIEN.map((f) => `${f}/*`)];
  const regeln = Object.create(null);
  const fRegeln = oben.get('rules');
  if (fRegeln && fRegeln.wert !== undefined) {
    if (!isObj(fRegeln.wert)) err(fRegeln.feld, fRegeln.wert, 'Must be an object of rule id → level');
    else for (const [k, { name, feld, wert: v }] of eintraege(fRegeln.wert, `${fRegeln.name}.`, ALTE_REGELN)) {
      const fam = alsFamilie(k);
      if (!alleAngaben.includes(k)) {
        err(feld, name, fam ? 'Unknown rule family' : 'Unknown rule id', meintest(k, alleAngaben, ALTE_REGELN));
        continue;
      }
      const stufe = neuerName(ALTE_STUFEN, v);
      if (!STUFEN_KONFIG.includes(stufe)) { err(feld, v, `Level must be ${STUFEN_KONFIG.join(' | ')}`, meintest(v, STUFEN_KONFIG, ALTE_STUFEN)); continue; }
      if (!fam && GESCHUETZT.has(k) && stufe !== 'block') {
        err(feld, v, 'This rule cannot be turned off or lowered', 'For a single path: add an entry to "exceptions" with rule and reason');
        continue;
      }
      if (fam) {
        const geschuetzt = REGEL_IDS.filter((id) => familieVon(id) === fam && GESCHUETZT.has(id));
        if (geschuetzt.length && stufe !== 'block') hinweise.push(`${feld}: ${geschuetzt.length} protected rule(s) of this family are only ever raised by this, never lowered or turned off`);
      }
      regeln[k] = stufe;
    }
  }

  const ausnahmen = [];
  const fAusnahmen = oben.get('exceptions');
  if (fAusnahmen && fAusnahmen.wert !== undefined) {
    const liste = fAusnahmen.wert;
    if (!Array.isArray(liste)) err(fAusnahmen.feld, liste, 'Must be a list');
    else {
      if (liste.length > MAX_AUSNAHMEN) err(fAusnahmen.feld, liste.length, `At most ${MAX_AUSNAHMEN} exceptions`);
      liste.slice(0, MAX_AUSNAHMEN).forEach((a, i) => {
        const feld = `${fAusnahmen.name}[${i}]`;
        if (!isObj(a)) { err(feld, a, 'Must be an object with path, reason and optionally rule'); return; }
        const vorher = fehler.length;
        const m = eintraege(a, `${feld}.`, ALTE_AUSNAHME_FELDER);
        for (const [k, e] of m) if (!AUSNAHME_FELDER.includes(k)) err(e.feld, e.wert, 'Unknown field', meintest(k, AUSNAHME_FELDER, ALTE_AUSNAHME_FELDER));
        const hole = (k) => m.get(k) ?? { feld: `${feld}.${k}`, wert: undefined };
        const pfad = hole('path'); const grund = hole('reason'); const regel = hole('rule');
        const muster = pruefeMuster(pfad.wert);
        if (muster) err(pfad.feld, pfad.wert, muster);
        if (typeof grund.wert !== 'string' || grund.wert.trim().length < MIN_GRUND) err(grund.feld, grund.wert, `Required field: a real reason (at least ${MIN_GRUND} characters)`);
        else if (grund.wert.length > 300) err(grund.feld, grund.wert, 'At most 300 characters');
        const angabe = neuerName(ALTE_REGELN, regel.wert);
        if (regel.wert !== undefined && !alleAngaben.includes(angabe)) err(regel.feld, regel.wert, 'Unknown rule id', meintest(regel.wert, alleAngaben, ALTE_REGELN));
        if (fehler.length > vorher) return;
        if (regel.wert === undefined) hinweise.push(`${feld}: without "rule" the exception covers every rule that can be turned off; protected rules must be named one by one`);
        ausnahmen.push({ pfad: pfad.wert, regel: angabe ?? null, grund: grund.wert.trim() });
      });
    }
  }

  const schwellen = Object.create(null);
  const fSchwellen = oben.get('thresholds');
  if (fSchwellen && fSchwellen.wert !== undefined) {
    if (!isObj(fSchwellen.wert)) err(fSchwellen.feld, fSchwellen.wert, 'Must be an object of name → number');
    else for (const [k, { feld, wert: v }] of eintraege(fSchwellen.wert, `${fSchwellen.name}.`, ALTE_SCHWELLEN)) {
      const namen = Object.keys(SCHWELLEN_GRENZEN);
      if (!namen.includes(k)) { const m = meintest(k, namen, ALTE_SCHWELLEN); err(feld, v, 'Unknown threshold', `${m ? `${m} ` : ''}Valid: ${namen.join(', ')}`); continue; }
      const g = SCHWELLEN_GRENZEN[k];
      if (typeof v !== 'number' || !Number.isFinite(v) || (g[2] && !Number.isInteger(v))) { err(feld, v, g[2] ? 'Must be a whole number' : 'Must be a number'); continue; }
      if (v < g[0] || v > g[1]) { err(feld, v, `Must be between ${g[0]} and ${g[1]} (default ${STANDARD_SCHWELLEN[k]})`); continue; }
      schwellen[k] = v;
    }
  }

  let failOn = null;
  if (roh.failOn !== undefined) {
    const stufe = neuerName(ALTE_STUFEN, roh.failOn);
    if (!STUFEN.includes(stufe)) err('failOn', roh.failOn, `Must be ${STUFEN.join(' | ')}`, meintest(roh.failOn, STUFEN, ALTE_STUFEN));
    else failOn = stufe;
  }

  if (fehler.length) return { konfig: null, fehler, hinweise };
  return { konfig: { version: SCHEMA_VERSION, regeln, ausnahmen, schwellen, failOn }, fehler, hinweise };
}

/** Text → geprüfte Konfiguration. Zu große oder kaputte Dateien sind ein Fehler, nie ein stiller Standard. */
export function ladeKonfig(text) {
  if (Buffer.byteLength(String(text)) > MAX_BYTES) return { konfig: null, fehler: [{ feld: '(file)', wert: '', meldung: `File is larger than ${MAX_BYTES / 1024} KB`, vorschlag: null }], hinweise: [] };
  let roh;
  try { roh = JSON.parse(String(text).replace(/^\ufeff/, '')); } catch (e) {
    return { konfig: null, fehler: [{ feld: '(file)', wert: '', meldung: `Not valid JSON: ${sauber(e.message).slice(0, 120)}`, vorschlag: null }], hinweise: [] };
  }
  return pruefeKonfig(roh);
}

export function fehlerText(f) {
  return `${f.feld}: ${f.meldung}${f.wert && f.wert !== 'undefined' ? ` (value ${f.wert})` : ''}${f.vorschlag ? ` – ${f.vorschlag}` : ''}`;
}
