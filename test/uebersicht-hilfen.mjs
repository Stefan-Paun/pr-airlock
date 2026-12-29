// Nachgebautes GitHub für die Tests zu `schleuse prs`: Liste, PR, Dateien, Konfiguration und Blobs, dazu gezielte Störungen.
import { datei, fuellung, pseudoBlob } from './hilfen.mjs';

export const sha = (n) => String(n).padStart(40, '0');
export const BOESE = datei('postcss.config.mjs', ['export default config;' + fuellung(507) + pseudoBlob(5200)]);
export const BINAER = { filename: 'public/a.woff2', status: 'added', additions: 0, deletions: 0, sha: sha('f') };

const antwort = (daten, status = 200, headers = {}) => new Response(typeof daten === 'string' ? daten : JSON.stringify(daten), { status, headers });

/**
 * prs: [{ nummer, titel, dateien, basis }] in beliebiger Reihenfolge. `stoere(url)` liefert null oder
 * { status } | { wirf: code } | { limit: true } (Stundenlimit verbraucht, Rückstellung weit weg).
 */
export function fakeGithub(prs, { konfig = null, stoere = () => null, dauer = () => 0, blob = null } = {}) {
  const urls = []; const aktiv = new Set(); let hoechstens = 0;
  const voll = (p) => ({ number: p.nummer, title: p.titel ?? `PR ${p.nummer}`, user: { login: 'someone' }, changed_files: p.dateien?.length ?? 1,
    head: { sha: sha(p.nummer), repo: { full_name: 'someone/b' } }, base: { sha: p.basis ?? sha('ba'), repo: { full_name: 'a/b' } } });
  const fetchImpl = async (url, init = {}) => {
    if ((init.method ?? 'GET') !== 'GET') throw new Error('nur lesen');
    urls.push(url);
    const s = stoere(url);
    if (s?.wirf) throw Object.assign(new TypeError('fetch failed'), { cause: { code: s.wirf } });
    if (s?.limit) return antwort({ message: 'API rate limit exceeded' }, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 1800) });
    if (s) return antwort({ message: 'x' }, s.status, s.status === 429 ? { 'retry-after': '0' } : {});
    const liste = /\/pulls\?.*[?&]page=(\d+)/.exec(url);
    if (liste) return antwort([...prs].sort((a, b) => b.nummer - a.nummer).slice((liste[1] - 1) * 100, liste[1] * 100).map(voll));
    if (url.includes('/contents/')) return konfig ? antwort(JSON.stringify(konfig)) : antwort({}, 404);
    if (url.includes('/git/blobs/')) return new Response(blob ?? Buffer.concat([Buffer.from('774f46320001000000015ff000130000', 'hex'), Buffer.alloc(200, 1)]));
    const nummer = Number(/\/pulls\/(\d+)/.exec(url)[1]);
    const p = prs.find((x) => x.nummer === nummer);
    if (url.includes('/files?')) return antwort(p.dateien ?? [datei('README.md', ['hi'])]);
    // pruefePr fragt den PR vor und nach dem Lesen ab: dazwischen ist er in Arbeit.
    if (aktiv.has(nummer)) aktiv.delete(nummer); else { aktiv.add(nummer); hoechstens = Math.max(hoechstens, aktiv.size); }
    await new Promise((r) => setTimeout(r, dauer(nummer)));
    return antwort(voll(p));
  };
  return { fetchImpl, urls, prs, hoechstens: () => hoechstens };
}
