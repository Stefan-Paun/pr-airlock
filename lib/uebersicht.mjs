// Alle offenen PRs eines Repos in einem Lauf: je PR `pruefePr`, daraus eine Übersicht. Nur lesend.
import { pruefePr } from './pruefung.mjs';
import { STUFEN, hoechsteStufe, zaehle } from './befund.mjs';
import { auszug } from './diff.mjs';

export const STANDARD_LIMIT = 50;
const GLEICHZEITIG = 3;

const rang = (stufe) => STUFEN.indexOf(stufe); // 'none' → -1, also hinter allen Stufen
const erreicht = (befunde, failOn) => befunde.some((b) => rang(b.stufe) >= rang(failOn));
// Titel und Fehlertexte sind Fremdtext: einmal hier säubern und kürzen, dann gilt es für jede Ausgabe.
const titelVon = (pr) => auszug(pr.title ?? '', 200) || '(no title)';

/** Lädt die Konfiguration je Basis-Stand nur einmal. Ein Fehler wird nicht gemerkt: Der nächste PR versucht es neu. */
function mitKonfigSpeicher(gh) {
  const speicher = new Map();
  return { ...gh, dateiAn(owner, repo, pfad, sha) {
    const schluessel = `${sha}:${pfad}`;
    if (!speicher.has(schluessel)) {
      const laden = gh.dateiAn(owner, repo, pfad, sha);
      speicher.set(schluessel, laden);
      laden.catch(() => speicher.delete(schluessel));
    }
    return speicher.get(schluessel);
  } };
}

/**
 * `pruefePr` macht aus einem nicht ladbaren Inhalt einen Befund und läuft weiter. Beim Rate-Limit wäre das irreführend:
 * Dann läge es am Lauf und nicht am PR. Deshalb merkt sich `stand`, ob und wo die Grenze zuschlug.
 */
function mitLimitWaechter(gh, stand) {
  const beobachte = (name) => async (...args) => {
    try { return await gh[name](...args); } catch (e) {
      if (e.limit) { stand.limit = e; if (name === 'dateiAn') stand.ohneKonfig = true; }
      throw e;
    }
  };
  return { ...gh, blobBytes: beobachte('blobBytes'), dateiAn: beobachte('dateiAn'), pr: beobachte('pr'), prDateien: beobachte('prDateien') };
}

function zusammenfassung(pr, ergebnis) {
  const { befunde, unterdrueckt, konfig, meta } = ergebnis;
  return {
    nummer: pr.number, titel: titelVon({ title: meta.titel }), headSha: meta.headSha,
    stufe: befunde.length ? hoechsteStufe(befunde) : 'none', anzahl: zaehle(befunde), regeln: [...new Set(befunde.map((b) => b.regel))],
    unterdrueckt: unterdrueckt.length, hinweise: meta.hinweise, failOn: konfig.failOn, erreicht: erreicht(befunde, konfig.failOn),
  };
}

/**
 * Prüft die neuesten `limit` offenen PRs, höchstens drei gleichzeitig. Ein PR, der sich nicht prüfen lässt, steht mit Grund in
 * `nichtGeprueft`. Ist das Rate-Limit verbraucht, beginnt kein weiterer PR, und die übrigen stehen ebenfalls dort (`gestoppt`).
 */
export async function pruefeOffene(gh, { owner, repo }, { limit = STANDARD_LIMIT, log = () => {}, eingaben = {} } = {}) {
  const { prs, mehr } = await gh.offenePrs(owner, repo);
  const dran = prs.slice(0, limit);
  log(`${owner}/${repo}: ${mehr ? 'at least ' : ''}${prs.length} open pull requests, checking ${dran.length}`);
  const quelle = mitKonfigSpeicher(gh);
  const geprueft = [];
  const nichtGeprueft = [];
  let gestoppt = false;

  const nicht = (pr, grund, wegenLimit) => nichtGeprueft.push({ nummer: pr.number, titel: titelVon(pr), headSha: pr.head?.sha, grund: auszug(grund, 300), wegenLimit });
  async function einer(pr) {
    if (gestoppt) return nicht(pr, 'Not started, the GitHub rate limit was used up before', true);
    const stand = { limit: null, ohneKonfig: false };
    let ergebnis;
    try { ergebnis = await pruefePr(mitLimitWaechter(quelle, stand), { owner, repo, nummer: pr.number }, { log, eingaben }); } catch (e) {
      if (stand.limit) gestoppt = true;
      return nicht(pr, e.message, Boolean(stand.limit));
    }
    if (stand.limit) {
      gestoppt = true;
      // Was vor der Grenze gefunden wurde, zählt trotzdem, sofern es die Schwelle auch ohne die ungelesenen Dateien erreicht.
      const echte = ergebnis.befunde.filter((b) => b.regel !== 'check/incomplete');
      if (stand.ohneKonfig || !erreicht(echte, ergebnis.konfig.failOn)) return nicht(pr, stand.limit.message, true);
    }
    geprueft.push(zusammenfassung(pr, ergebnis));
  }
  let naechster = 0;
  await Promise.all(Array.from({ length: GLEICHZEITIG }, async () => { while (naechster < dran.length) await einer(dran[naechster++]); }));

  // Feste Reihenfolge, egal welcher PR zuerst fertig war: das Schlimmste zuerst, bei gleicher Stufe der neueste.
  geprueft.sort((a, b) => rang(b.stufe) - rang(a.stufe) || b.nummer - a.nummer);
  nichtGeprueft.sort((a, b) => b.nummer - a.nummer);
  return { ziel: `${owner}/${repo}`, offen: prs.length, offenMindestens: mehr, limit, jenseits: prs.length - dran.length, gestoppt, geprueft, nichtGeprueft };
}

/** 1: ein PR erreicht seine Schwelle. 2: keiner, aber mindestens einer blieb ungeprüft. PRs jenseits von `limit` zählen nicht. */
export function uebersichtCode({ geprueft, nichtGeprueft }) {
  if (geprueft.some((p) => p.erreicht)) return 1;
  return nichtGeprueft.length ? 2 : 0;
}
