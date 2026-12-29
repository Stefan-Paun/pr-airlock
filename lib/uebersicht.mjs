// Alle offenen PRs eines Repos in einem Lauf: je PR `pruefePr`, daraus eine Übersicht. Nur lesend.
import { pruefePr } from './pruefung.mjs';
import { STUFEN, hoechsteStufe, zaehle, originalName } from './befund.mjs';
import { auszug, saeuberePfad } from './diff.mjs';

export const STANDARD_LIMIT = 50;
const GLEICHZEITIG = 3;

const rang = (stufe) => STUFEN.indexOf(stufe); // 'none' → -1, also hinter allen Stufen
const erreicht = (befunde, failOn) => befunde.some((b) => rang(b.stufe) >= rang(failOn));
// Titel und Fehlertexte sind Fremdtext: einmal hier säubern und kürzen, dann gilt es für jede Ausgabe.
/** Wie `auszug`, lässt aber beim Kürzen kein halbes Emoji stehen. */
export const kurzTitel = (titel, max) => auszug(titel, max).replace(/[\ud800-\udbff](?=…$)/, '');
const titelVon = (pr) => kurzTitel(pr.title ?? '', 200) || '(no title)';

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
 * `pruefePr` macht aus einem nicht ladbaren Inhalt einen Befund und läuft weiter. Bei Netzfehler, Serverfehler oder Rate-Limit wäre das
 * hier irreführend: Dann liegt es am Lauf und nicht am PR. Deshalb merkt sich `stand` den Fehler und die ungelesenen Dateien.
 * Ein 4xx auf eine Datei (z. B. zu groß) gehört dagegen zum PR und bleibt der Befund, den auch `pr` meldet.
 * `lauf.limit` gilt für alle PRs: Nach der ersten Sperre geht keine Anfrage mehr hinaus.
 */
function mitWaechter(gh, lauf, stand) {
  const beobachte = (name) => async (...args) => {
    try {
      if (lauf.limit) throw lauf.limit;
      const r = await gh[name](...args);
      if (name === 'prDateien') stand.dateien = r;
      return r;
    } catch (e) {
      if (e.limit) lauf.limit ??= e;
      if (e.limit || !(e.status < 500)) {
        stand.fehler ??= e;
        if (name === 'dateiAn') stand.ohneKonfig = true;
        if (name === 'blobBytes') for (const d of stand.dateien) if (d.sha === args[2]) stand.ungelesen.add(d.filename).add(saeuberePfad(d.filename));
      }
      throw e;
    }
  };
  return Object.fromEntries(['pr', 'prDateien', 'blobBytes', 'dateiAn'].map((name) => [name, beobachte(name)]));
}

function zusammenfassung(pr, { befunde, unterdrueckt, konfig, meta }, teilweise) {
  return {
    nummer: pr.number, titel: titelVon({ title: meta.titel }), headSha: meta.headSha,
    stufe: befunde.length ? hoechsteStufe(befunde) : 'none', anzahl: zaehle(befunde), regeln: [...new Set(befunde.map((b) => b.regel))],
    unterdrueckt: unterdrueckt.length, hinweise: meta.hinweise, teilweise, failOn: konfig.failOn, erreicht: erreicht(befunde, konfig.failOn),
  };
}

/**
 * Prüft die neuesten `limit` offenen PRs, höchstens drei gleichzeitig. Ein PR, der sich nicht prüfen lässt, steht mit Grund in
 * `nichtGeprueft`. Ist das Rate-Limit verbraucht, beginnt kein weiterer PR, und die übrigen stehen ebenfalls dort (`gestoppt`).
 */
export async function pruefeOffene(gh, { owner, repo }, { limit = STANDARD_LIMIT, log = () => {}, eingaben = {} } = {}) {
  const { prs, mehr } = await gh.offenePrs(owner, repo);
  const dran = prs.slice(0, limit);
  log(`${owner}/${repo}: checking ${dran.length} of ${mehr ? 'at least ' : ''}${prs.length} open pull requests`);
  const quelle = mitKonfigSpeicher(gh);
  const geprueft = [];
  const nichtGeprueft = [];
  const lauf = { limit: null };

  const nicht = (pr, e) => nichtGeprueft.push({ nummer: pr.number, titel: titelVon(pr), headSha: pr.head?.sha, grund: auszug(e.message, 300), wegenLimit: Boolean(e.limit) });
  async function einer(pr) {
    if (lauf.limit) return nicht(pr, { message: 'Not started, the GitHub rate limit was used up before', limit: true });
    const stand = { fehler: null, ohneKonfig: false, dateien: [], ungelesen: new Set() };
    let ergebnis;
    try { ergebnis = await pruefePr(mitWaechter(quelle, lauf, stand), { owner, repo, nummer: pr.number }, { log, eingaben }); } catch (e) { return nicht(pr, e); }
    if (stand.fehler) {
      // Befunde zu ungelesenen Dateien sind geraten (manche Regeln prüfen dann nur grob). Was in gelesenen Dateien steht, zählt trotzdem.
      const befunde = ergebnis.befunde.filter((b) => b.regel.startsWith('config/') || !(stand.ungelesen.has(b.datei) || stand.ungelesen.has(originalName(b))));
      if (stand.ohneKonfig || !erreicht(befunde, ergebnis.konfig.failOn)) return nicht(pr, stand.fehler);
      ergebnis = { ...ergebnis, befunde };
    }
    geprueft.push(zusammenfassung(pr, ergebnis, Boolean(stand.fehler)));
  }
  let naechster = 0;
  await Promise.all(Array.from({ length: GLEICHZEITIG }, async () => { while (naechster < dran.length) await einer(dran[naechster++]); }));

  // Feste Reihenfolge, egal welcher PR zuerst fertig war: das Schlimmste zuerst, bei gleicher Stufe der neueste.
  geprueft.sort((a, b) => rang(b.stufe) - rang(a.stufe) || b.nummer - a.nummer);
  nichtGeprueft.sort((a, b) => b.nummer - a.nummer);
  return { ziel: `${owner}/${repo}`, offen: prs.length, offenMindestens: mehr, limit, jenseits: prs.length - dran.length + (mehr ? 1 : 0), gestoppt: Boolean(lauf.limit), geprueft, nichtGeprueft };
}

/** 1: ein PR erreicht seine Schwelle. 2: keiner, aber mindestens einer blieb ungeprüft. PRs jenseits von `limit` zählen nicht. */
export function uebersichtCode({ geprueft, nichtGeprueft }) {
  if (geprueft.some((p) => p.erreicht)) return 1;
  return nichtGeprueft.length ? 2 : 0;
}
