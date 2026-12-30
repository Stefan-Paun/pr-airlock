import { pruefeDateien, BINAER_ENDUNGEN } from './regeln/index.mjs';
import { endung } from './diff.mjs';
import { STUFEN, hoechsteStufe, befund } from './befund.mjs';
import { ladeKonfig } from './konfig/schema.mjs';
import { wirksameKonfig, wendeKonfigAn } from './konfig/anwenden.mjs';
import { aenderungsBefund, ungueltigBefund, KONFIG_DATEI } from './konfig/aenderung.mjs';
import { MAX_BYTES } from './konfig/schema.mjs';

/**
 * Konfiguration des Basis-Stands: Text (oder null = es gibt keine) → geprüfte Konfiguration.
 * Kaputt oder nicht lesbar heißt: Standard gilt und ein Befund `config/invalid` (fail-closed).
 */
export function basisKonfig(text) {
  if (text == null) return { konfig: null, befunde: [], hinweise: [] };
  const r = ladeKonfig(Buffer.from(text).toString('utf8'));
  if (!r.konfig) return { konfig: null, befunde: [ungueltigBefund('schema errors', r.fehler)], hinweise: [] };
  return { konfig: r.konfig, befunde: [], hinweise: r.hinweise };
}

/** Gemeinsamer Schluss: Konfiguration anwenden, Konfig-Befunde anhängen, Meta bauen. */
export function abschluss(ergebnis, { konfig, konfigBefunde, konfigHinweise = [], eingaben = {}, meta }) {
  const wirksam = wirksameKonfig(konfig, eingaben);
  const { befunde, unterdrueckt } = wendeKonfigAn(ergebnis.befunde, wirksam);
  // Das Schlimmste zuerst: Berichte werden lang, und der PR-Kommentar wird hinten gekürzt. Gleiche Stufen behalten ihre Reihenfolge.
  const alle = [...befunde, ...konfigBefunde].sort((a, b) => STUFEN.indexOf(b.stufe) - STUFEN.indexOf(a.stufe));
  const hinweise = [...ergebnis.hinweise, ...konfigHinweise];
  return {
    ...ergebnis, befunde: alle, hinweise, unterdrueckt,
    konfig: { quelle: wirksam.quelle, failOn: wirksam.failOn, failOnQuelle: wirksam.failOnQuelle },
    meta: { ...meta, hinweise, stufe: hoechsteStufe(alle) },
  };
}

const kurz = (sha) => String(sha || '?').slice(0, 7);
// So lange auf die API warten, wenn sie kurz nach einem Push noch den alten Stand zeigt.
export const STAND_WARTE_SEK = [2, 5];

/** PR-Daten, die zum Commit `headSha` gehören. Steht der PR auch nach dem Warten woanders, ist der Lauf überholt: Fehler. */
async function prAmStand(gh, { owner, repo, nummer, headSha }, { log, standWarteSek }) {
  for (let versuch = 0; ; versuch++) {
    const pr = await gh.pr(owner, repo, nummer);
    if (!headSha || pr.head?.sha === headSha) return pr;
    if (versuch >= standWarteSek.length) throw new Error(`This run is for commit ${kurz(headSha)}, but the pull request is at ${kurz(pr.head?.sha)} now. Nothing was judged; look at the run for the current commit.`);
    log(`GitHub still shows commit ${kurz(pr.head?.sha)} instead of ${kurz(headSha)}, asking again in ${standWarteSek[versuch]} s`);
    await new Promise((r) => setTimeout(r, standWarteSek[versuch] * 1000));
  }
}

const istSha = (sha) => typeof sha === 'string' && /^[0-9a-f]{40}$/.test(sha);

/**
 * PR und Dateiliste, die zu einem Stand gehören. Die Dateiliste der API gilt immer für den neuesten Stand, deshalb werden Kopf und
 * Basis vor und nach dem Lesen verglichen. Hat sich etwas geändert, beginnt das Lesen einmal von vorn; danach steht in `unklar`, warum es keinen Stand gibt.
 */
async function leseStand(gh, ref, opts) {
  const { owner, repo, nummer, headSha } = ref;
  const ohneSha = 'GitHub did not name the commit of this pull request, so no result can belong to one. Nothing was judged.';
  for (let versuch = 0; ; versuch++) {
    const pr = await prAmStand(gh, ref, opts);
    if (!istSha(pr.head?.sha)) return { pr, unklar: ohneSha };
    const dateien = await gh.prDateien(owner, repo, nummer);
    const danach = await gh.pr(owner, repo, nummer);
    if (!istSha(danach.head?.sha)) return { pr, unklar: ohneSha };
    const kopfNeu = danach.head.sha !== pr.head.sha;
    if (!kopfNeu && danach.base?.sha === pr.base?.sha) return { pr, dateien };
    if (kopfNeu && headSha) throw new Error(`The pull request changed from commit ${kurz(pr.head.sha)} to ${kurz(danach.head.sha)} while its files were being read. Nothing was judged; check the current commit.`);
    if (versuch) return { pr, unklar: 'The pull request or its base kept changing while it was being read, also on the second try. Nothing was judged; check it again.' };
    opts.log(`the pull request changed while it was being read (commit ${kurz(pr.head.sha)} → ${kurz(danach.head.sha)}, base ${kurz(pr.base?.sha)} → ${kurz(danach.base?.sha)}), starting again`);
  }
}

/**
 * Prüft einen PR über die API: nie auschecken, nie ausführen, nur lesen.
 * Konfiguration kommt vom Ziel-Commit (base.sha), nie aus dem PR; ändert der PR die Datei, ist das ein Befund und die Änderung wirkt nicht.
 * `headSha` (aus dem Event der Action): Nur dieser Commit wird beurteilt; ein neuerer Push hat seinen eigenen Lauf.
 */
export async function pruefePr(gh, { owner, repo, nummer, headSha }, { log = () => {}, eingaben = {}, standWarteSek = STAND_WARTE_SEK } = {}) {
  const { pr, dateien, unklar } = await leseStand(gh, { owner, repo, nummer, headSha }, { log, standWarteSek });
  if (unklar) {
    const b = befund({ regel: 'check/incomplete', stufe: 'block', datei: '(PR)', warum: unklar, quelle: 'The file list of the GitHub API always shows the newest state of a pull request' });
    return abschluss({ befunde: [b], hinweise: [], geprueft: 0 }, { konfig: null, konfigBefunde: [], eingaben, meta: { ziel: `${owner}/${repo}#${nummer}`, titel: pr.title, autor: pr.user?.login, dateien: 0 } });
  }
  log(`${owner}/${repo}#${nummer}: ${dateien.length} files, head ${pr.head?.repo?.full_name || '?'}@${kurz(pr.head?.sha)}`);

  let basis = { konfig: null, befunde: [], hinweise: [] };
  if (pr.base?.sha) {
    try { basis = basisKonfig(await gh.dateiAn(owner, repo, KONFIG_DATEI, pr.base.sha)); } catch (e) {
      basis = { konfig: null, befunde: [ungueltigBefund(`not readable: ${e.message}`)], hinweise: [] };
    }
  } else log('base.sha is missing in the PR response, no configuration loaded');
  const konfigBefunde = [...basis.befunde];

  const angefasst = dateien.find((d) => d.filename === KONFIG_DATEI || d.previous_filename === KONFIG_DATEI);
  if (angefasst) {
    const weg = angefasst.status === 'removed' || angefasst.filename !== KONFIG_DATEI;
    let kopfText = null;
    if (!weg) { try { const b = await gh.blobBytes(owner, repo, angefasst.sha, MAX_BYTES + 1); kopfText = b ? Buffer.from(b).toString('utf8') : null; } catch { kopfText = null; } }
    konfigBefunde.push(aenderungsBefund({ basisKonfig: basis.konfig, kopfText, geloescht: weg }));
  }

  // head.repo ist null, wenn der Fork gelöscht wurde – das ist erst recht fremd.
  const ausFork = !pr.head?.repo || !pr.base?.repo || pr.head.repo.full_name !== pr.base.repo.full_name;
  const ladeBytes = (d, maxBytes) => gh.blobBytes(owner, repo, d.sha, maxBytes);
  const schwellen = wirksameKonfig(basis.konfig, eingaben).schwellen;
  const ergebnis = await pruefeDateien(dateien, { ladeBytes, kontext: { ausFork, erwarteteDateien: pr.changed_files, schwellen } });
  return abschluss(ergebnis, {
    konfig: basis.konfig, konfigBefunde, konfigHinweise: basis.hinweise.map((h) => `Configuration: ${h}`), eingaben,
    meta: { ziel: `${owner}/${repo}#${nummer}`, titel: pr.title, autor: pr.user?.login, ausFork, headSha: pr.head?.sha, dateien: dateien.length },
  });
}

/** Eine komplett „hinzugefügte“ Textdatei als API-förmiger Patch (für `files` und `scan`). */
export function alsHinzugefuegt(pfad, bytes) {
  const zeilen = bytes.toString('utf8').split('\n');
  return { filename: pfad, additions: zeilen.length, deletions: 0,
    patch: ['@@ -0,0 +1,' + zeilen.length + ' @@', ...zeilen.map((z) => '+' + z)].join('\n') };
}

/**
 * Prüft lokale Dateien: Textdateien zählen als komplett „hinzugefügt“, Binärdateien gehen nur durch die Magic-Byte-Prüfung.
 * `basisText`: Inhalt von .schleuse.json am Merge-Base (null = dort gibt es keine, undefined = nicht nachgeschlagen → keine Konfiguration).
 */
export async function pruefeLokal(dateien, { basisText, eingaben = {} } = {}) {
  const liste = dateien.map(({ pfad, bytes }) => {
    const binaer = BINAER_ENDUNGEN.has(endung(pfad)) || bytes.subarray(0, 512).includes(0);
    if (binaer) return { filename: pfad, status: 'added', additions: 0, deletions: 0, sha: null, _bytes: bytes };
    return { ...alsHinzugefuegt(pfad, bytes), status: 'added', sha: null, _bytes: bytes };
  });
  const basis = basisText === undefined ? { konfig: null, befunde: [], hinweise: [] } : basisKonfig(basisText);
  const konfigBefunde = [...basis.befunde];
  const angefasst = basisText === undefined ? null : liste.find((d) => d.filename === KONFIG_DATEI);
  if (angefasst && Buffer.compare(angefasst._bytes, basisText == null ? Buffer.alloc(0) : Buffer.from(basisText)) !== 0) {
    konfigBefunde.push(aenderungsBefund({ basisKonfig: basis.konfig, kopfText: angefasst._bytes.toString('utf8') }));
  }
  const schwellen = wirksameKonfig(basis.konfig, eingaben).schwellen;
  const ergebnis = await pruefeDateien(liste, { ladeBytes: async (d, maxBytes) => d._bytes.subarray(0, maxBytes), maxBlobs: Infinity, kontext: { schwellen } });
  return abschluss(ergebnis, { konfig: basis.konfig, konfigBefunde, konfigHinweise: basis.hinweise.map((h) => `Configuration: ${h}`), eingaben, meta: { ziel: 'local files', dateien: liste.length } });
}
