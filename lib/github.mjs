// GitHub-API nur lesend (plus optional ein Kommentar). Token steht nur im Header, nie in URL oder Fehlertext.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { frist, retryAfterSek, mitZufall, ZEITLIMIT_MS, ZEITLIMIT_KURZ_MS, MAX_AUSFALL_SEK, MAX_WARTE_SEK } from './netz.mjs';
import { VERSION } from './version.mjs';

const exec = promisify(execFile);
const API = 'https://api.github.com';
export const WARTE_SEK = [5, 20, 60];
// Netzwackler: kurz warten und noch einmal lesen. Je Lauf begrenzt, damit ein Ausfall bei 300 Dateien nicht 300-mal wartet.
export const NETZ_WARTE_SEK = [1, 3, 9];
const MAX_NETZ_WIEDERHOLUNGEN = 10;
export const MAX_LISTE_SEITEN = 30;
const MAX_LISTE_DURCHGAENGE = 5;
const SERVERFEHLER = new Set([500, 502, 503, 504]);
const schlafe = (ms) => new Promise((r) => setTimeout(r, ms));

export async function githubToken(env = process.env) {
  if (env.GITHUB_TOKEN) return env.GITHUB_TOKEN;
  if (env.GH_TOKEN) return env.GH_TOKEN;
  try {
    const { stdout } = await exec('gh', ['auth', 'token'], { timeout: 5000 });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

export function parsePrRef(ref) {
  const m = /^(?:https:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\/pull\/|#)(\d+)\/?$/.exec(String(ref).trim());
  if (!m) throw new Error(`Not a PR reference: ${ref} (expected owner/repo#123 or a PR URL)`);
  return { owner: m[1], repo: m[2], nummer: Number(m[3]) };
}

/** `owner/repo` oder die Adresse des Repos, auch mit /pulls am Ende. */
export function parseRepoRef(ref) {
  const text = String(ref).trim();
  const m = /^(?:https:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/pulls)?\/?$/.exec(text);
  if (m && ![m[1], m[2]].some((t) => /^\.+$/.test(t))) return { owner: m[1], repo: m[2] };
  const einzeln = /(?:\/pull\/|#)\d+\/?$/.test(text) ? '; for a single pull request use: schleuse pr' : '';
  throw new Error(`Not a repository: ${ref} (expected owner/repo or a repository URL${einzeln})`);
}

export function client({ token, fetchImpl = fetch, api = API, log = () => {}, warteSek = WARTE_SEK, netzWarteSek = NETZ_WARTE_SEK,
  zeitlimitMs = ZEITLIMIT_MS, zufall = Math.random, pause = schlafe, jetzt = Date.now } = {}) {
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': `schleuse/${VERSION}`, ...(token ? { Authorization: `Bearer ${token}` } : {}) };

  // Retry-After kann Sekunden oder ein HTTP-Datum sein; x-ratelimit-reset ist eine Unix-Zeit.
  function wartezeit(res, standard) {
    const ra = retryAfterSek(res);
    if (ra !== null) return ra;
    const reset = Number(res.headers?.get?.('x-ratelimit-reset'));
    if (Number.isFinite(reset) && reset > 0) return Math.min(MAX_WARTE_SEK, Math.max(1, Math.ceil(reset - Date.now() / 1000)));
    return standard;
  }

  // Ist das Stundenlimit verbraucht und die Rückstellung weiter weg als alle Wiederholungen zusammen, hilft Warten nicht.
  // Dann gilt die Sperre für den ganzen Lauf: sofort ein klarer Fehler, keine weiteren Anfragen bis zur Rückstellung.
  let gesperrtBis = 0;
  function aufgebraucht(res) {
    if (res.headers?.get?.('retry-after') || res.headers?.get?.('x-ratelimit-remaining') !== '0') return false;
    const reset = Number(res.headers.get('x-ratelimit-reset'));
    if (!Number.isFinite(reset) || reset - Date.now() / 1000 <= warteSek.length * MAX_WARTE_SEK) return false;
    gesperrtBis = reset * 1000;
    return true;
  }
  function limitFehler() {
    const minuten = Math.ceil((gesperrtBis - Date.now()) / 60000);
    const err = new Error(`GitHub rate limit used up, resets in ${minuten} min.${token ? '' : ' Without a token GitHub allows 60 requests per hour: set GITHUB_TOKEN or run "gh auth login".'}`);
    err.status = 403;
    err.limit = true;
    return err;
  }

  // Nur wiederholen, wenn es wirklich nach Rate-Limit aussieht – ein echtes 403 (kein Zugriff) bleibt ein Fehler.
  function istRateLimit(res, text) {
    if (res.status === 429) return true;
    if (res.status !== 403) return false;
    return res.headers?.get?.('x-ratelimit-remaining') === '0' || Boolean(res.headers?.get?.('retry-after')) || /rate limit/i.test(text || '');
  }

  // Node meldet nur „fetch failed“, der Grund (DNS, Proxy, Zertifikat) steckt in cause. Der Token darf auch hier nicht durchrutschen.
  function netzFehler(url, e) {
    const c = e.cause;
    const grund = c?.code || c?.errors?.[0]?.code || c?.message || e.message;
    return new Error(`Could not reach ${new URL(url).host} (${token ? String(grund).replaceAll(token, '***') : grund})`);
  }

  let netzWiederholungen = 0;
  let ausfallSek = 0;
  /** Darf diese Anfrage nach einem Netzfehler noch einmal laufen? Nur Lesen: Ein wiederholtes POST könnte doppelt kommentieren. */
  async function nochmal(method, versuch, err, beginn, vorgabeSek = null) {
    ausfallSek += (jetzt() - beginn) / 1000;
    if (method !== 'GET' || versuch >= netzWarteSek.length || netzWiederholungen >= MAX_NETZ_WIEDERHOLUNGEN) return false;
    const sek = vorgabeSek ?? mitZufall(netzWarteSek[versuch], zufall);
    if (ausfallSek + sek > MAX_AUSFALL_SEK) return false;
    netzWiederholungen++;
    ausfallSek += sek;
    log(`github: ${err.message}, trying again in ${Math.round(sek * 10) / 10} s`);
    await pause(sek * 1000);
    return true;
  }

  /**
   * Anfrage samt `lesen(res, uhr)`: Auch ein Abbruch mitten im Inhalt ist ein Netzfehler und wird wiederholt.
   * Das Zeitlimit gilt für den ganzen Versuch; wer in Schritten liest, stellt die Uhr mit `uhr.neu()` je Schritt zurück.
   */
  async function hole(pfad, { method = 'GET', body, accept, lesen = (res) => res.text() } = {}) {
    const url = pfad.startsWith('http') ? pfad : `${api}${pfad}`;
    const kopf = { ...headers, ...(accept ? { Accept: accept } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) };
    let versuch = 0; let netzVersuch = 0;
    for (;;) {
      if (Date.now() < gesperrtBis) throw limitFehler();
      let res; let text;
      const beginn = jetzt();
      const uhr = frist(ausfallSek >= MAX_AUSFALL_SEK ? Math.min(zeitlimitMs, ZEITLIMIT_KURZ_MS) : zeitlimitMs);
      try {
        res = await uhr.mit(fetchImpl(url, { method, headers: kopf, body: body ? JSON.stringify(body) : undefined, signal: uhr.signal }));
        if (res.ok) return await uhr.mit(lesen(res, uhr));
        text = await uhr.mit(res.text());
      } catch (e) {
        uhr.ende(); // vor der Pause, sonst läuft sie in der Wartezeit ab
        const err = netzFehler(url, e);
        if (await nochmal(method, netzVersuch++, err, beginn)) continue;
        throw err;
      } finally { uhr.ende(); }
      if (istRateLimit(res, text) && aufgebraucht(res)) throw limitFehler();
      if (method === 'GET' && versuch < warteSek.length && istRateLimit(res, text)) {
        const sek = wartezeit(res, warteSek[versuch]);
        log(`github: rate limit, waiting ${sek} s (attempt ${versuch + 1}/${warteSek.length})`);
        await pause(sek * 1000);
        versuch++;
        continue;
      }
      const err = new Error(`GitHub ${res.status} for ${new URL(url).pathname}: ${text.slice(0, 160).replace(/\s+/g, ' ')}`);
      err.status = res.status;
      if (istRateLimit(res, text)) err.limit = true; // auch nach allen Wartezeiten noch gesperrt
      if (SERVERFEHLER.has(res.status) && await nochmal(method, netzVersuch++, err, beginn, retryAfterSek(res))) continue;
      throw err;
    }
  }

  async function anfrage(pfad, opts) {
    const text = await hole(pfad, opts);
    return { daten: text ? JSON.parse(text) : null };
  }

  /** Eine Seite einer Liste. Ob es weitergeht, sagt der Link-Kopf; eine kurze Seite allein beweist kein Ende. */
  async function listenSeite(pfad) {
    const { text, link } = await hole(pfad, { lesen: async (res) => ({ text: await res.text(), link: res.headers?.get?.('link') }) });
    const daten = JSON.parse(text);
    return { daten, weiter: link ? /rel="next"/.test(link) : daten.length === 100 };
  }

  // Liest höchstens maxBytes aus einem Antwort-Body und bricht dann ab – riesige Blobs landen nie ganz im Speicher.
  async function kopfBytes(res, maxBytes, uhr) {
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const teile = []; let n = 0;
      try {
        while (n < maxBytes) {
          uhr.neu();
          const { value, done } = await reader.read();
          if (done) break;
          teile.push(value); n += value.length;
        }
      } finally {
        reader.cancel().catch(() => {}); // nicht darauf warten: Bei einer hängenden Verbindung käme nie etwas
      }
      return Buffer.concat(teile.map((t) => Buffer.from(t))).subarray(0, maxBytes);
    }
    const alles = Buffer.from(await res.arrayBuffer());
    return alles.subarray(0, maxBytes);
  }

  return {
    async pr(owner, repo, nummer) {
      const { daten } = await anfrage(`/repos/${owner}/${repo}/pulls/${nummer}`);
      return daten;
    },
    /**
     * Alle offenen PRs, neueste zuerst. `mehr`: Nach MAX_LISTE_SEITEN war noch nicht Schluss, die Zahl ist also ein Mindestwert.
     * Schließt jemand beim Blättern einen PR, rutscht der erste der nächsten Seite auf die schon gelesene und fehlt.
     * Eine Liste über mehrere Seiten wird deshalb so oft gelesen, bis nichts mehr dazukommt. Was erst nach dem Start aufgeht, zählt nicht.
     */
    async offenePrs(owner, repo) {
      const alle = new Map();
      let neuester = Infinity;
      for (let durchgang = 1; durchgang <= MAX_LISTE_DURCHGAENGE; durchgang++) {
        const vorher = alle.size;
        let seite = 1; let weiter = true;
        for (; weiter && seite <= MAX_LISTE_SEITEN; seite++) {
          const r = await listenSeite(`/repos/${owner}/${repo}/pulls?state=open&sort=created&direction=desc&per_page=100&page=${seite}`);
          for (const pr of r.daten) if (pr.number <= neuester && !alle.has(pr.number)) alle.set(pr.number, pr);
          weiter = r.weiter;
        }
        if (durchgang === 1) neuester = Math.max(0, ...alle.keys());
        if (seite === 2 || (durchgang > 1 && alle.size === vorher)) return { prs: [...alle.values()].sort((a, b) => b.number - a.number), mehr: weiter };
      }
      throw new Error('The list of open pull requests kept changing while it was being read. Nothing was checked; try again.');
    },
    /** Alle geänderten Dateien, paginiert (GitHub: max 3000). */
    async prDateien(owner, repo, nummer) {
      const alle = [];
      for (let seite = 1; seite <= 30; seite++) {
        const { daten } = await anfrage(`/repos/${owner}/${repo}/pulls/${nummer}/files?per_page=100&page=${seite}`);
        alle.push(...daten);
        if (daten.length < 100) break;
      }
      return alle;
    },
    /** Erste Bytes eines Blobs als Rohdaten (Media-Type raw), gestreamt und nach maxBytes abgebrochen. */
    async blobBytes(owner, repo, sha, maxBytes = 256 * 1024) {
      if (!/^[0-9a-f]{40}$/.test(sha || '')) return null;
      return hole(`/repos/${owner}/${repo}/git/blobs/${sha}`, { accept: 'application/vnd.github.raw+json', lesen: (res, uhr) => kopfBytes(res, maxBytes, uhr) });
    },
    /** Inhalt einer Datei an einem festen Commit (Basis-Stand), höchstens maxBytes. null, wenn es sie dort nicht gibt. */
    async dateiAn(owner, repo, pfad, sha, maxBytes = 64 * 1024 + 1) {
      if (!/^[0-9a-f]{40}$/.test(sha || '')) throw new Error('Commit is not a 40-character SHA');
      try {
        return await hole(`/repos/${owner}/${repo}/contents/${pfad.split('/').map(encodeURIComponent).join('/')}?ref=${sha}`, { accept: 'application/vnd.github.raw+json', lesen: (res, uhr) => kopfBytes(res, maxBytes, uhr) });
      } catch (e) {
        if (e.status === 404) return null;
        throw e;
      }
    },
    /** Login des Token-Inhabers (null bei App-Token ohne /user). */
    async ich() {
      try { const { daten } = await anfrage('/user'); return daten?.login || null; } catch { return null; }
    },
    async kommentare(owner, repo, nummer) {
      const alle = [];
      for (let seite = 1; seite <= 30; seite++) {
        const { daten } = await anfrage(`/repos/${owner}/${repo}/issues/${nummer}/comments?per_page=100&page=${seite}`);
        alle.push(...daten);
        if (daten.length < 100) break;
      }
      return alle;
    },
    async kommentarSetzen(owner, repo, nummer, body) {
      return anfrage(`/repos/${owner}/${repo}/issues/${nummer}/comments`, { method: 'POST', body: { body } });
    },
    async kommentarAendern(owner, repo, id, body) {
      return anfrage(`/repos/${owner}/${repo}/issues/comments/${id}`, { method: 'PATCH', body: { body } });
    },
  };
}
