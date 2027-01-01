// Zeitlimit und Wartezeiten für lesende Netzanfragen. Kennt weder GitHub noch Token.
export const ZEITLIMIT_MS = 30_000;
/** Ist ein Lauf schon MAX_AUSFALL_SEK im Rückstand, wartet er je Anfrage nur noch so lange. Sonst kosten 300 Dateien bei hängender API Stunden. */
export const ZEITLIMIT_KURZ_MS = 5_000;
/**
 * So viel Zeit darf ein Lauf insgesamt an Netz- und Serverfehler verlieren (fehlgeschlagene Versuche plus Pausen), bevor er nichts mehr
 * wiederholt. Gleichzeitige Anfragen (`prs`) zählen zusammen.
 */
export const MAX_AUSFALL_SEK = 300;
export const MAX_WARTE_SEK = 120;
const ZUFALLSANTEIL = 0.25;

/** Sekunden aus Retry-After (Zahl oder HTTP-Datum), zwischen 1 und MAX_WARTE_SEK. null = kein brauchbarer Kopf. */
export function retryAfterSek(res) {
  const ra = res.headers?.get?.('retry-after');
  if (!ra) return null;
  const n = Number(ra);
  const sek = Number.isFinite(n) ? n : Math.ceil((Date.parse(ra) - Date.now()) / 1000);
  return Number.isFinite(sek) ? Math.min(MAX_WARTE_SEK, Math.max(1, sek)) : null;
}

/** Wartezeit plus bis zu einem Viertel Zufall, damit viele Läufe nach einem Ausfall nicht im selben Moment wiederkommen. */
export const mitZufall = (sek, zufall = Math.random) => sek * (1 + ZUFALLSANTEIL * zufall());

/**
 * Zeitlimit für einen Versuch. `signal` bricht die Anfrage ab. `mit(promise)` wartet höchstens bis zum Ablauf, auch wenn die Gegenseite
 * den Abbruch nicht beachtet. `neu()` stellt die Uhr zurück (je Leseschritt), `ende()` hält sie an und gehört in ein finally.
 */
export function frist(ms) {
  const steuerung = new AbortController();
  let uhr; let fertig = false;
  let melde;
  const ablauf = new Promise((_, reject) => { melde = reject; });
  ablauf.catch(() => {}); // läuft die Uhr ab, während gerade niemand wartet, ist das kein unbehandelter Fehler
  const neu = () => {
    clearTimeout(uhr);
    if (fertig) return;
    uhr = setTimeout(() => {
      fertig = true;
      const e = new Error(`no answer within ${ms / 1000} s`);
      melde(e);
      steuerung.abort(e);
    }, ms);
  };
  neu();
  return { signal: steuerung.signal, neu, mit: (promise) => Promise.race([promise, ablauf]), ende: () => { fertig = true; clearTimeout(uhr); } };
}
