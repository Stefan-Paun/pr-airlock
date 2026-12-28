// Sicherer git-Aufruf für den lokalen Modus. Das geprüfte Repo ist Fremdmaterial:
// nur Argument-Listen (nie eine Shell), bereinigte Umgebung, und alles abgeschaltet, was Befehle auslösen kann
// (Hooks, Pager, fsmonitor, externe Diff-Treiber, textconv, Filter, Ersetzungs-Objekte).
import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import os from 'node:os';

const AUS = os.devNull;

// Per -c überschrieben (höchste Priorität, schlägt .git/config des geprüften Repos).
export const GIT_SCHALTER = [
  '--no-pager',
  '-c', 'core.fsmonitor=false',
  '-c', `core.hooksPath=${AUS}`,
  '-c', 'core.pager=cat',
  '-c', `core.attributesFile=${AUS}`,
  '-c', 'core.untrackedCache=false',
  '-c', 'core.quotePath=false',
  '-c', 'diff.renames=false',
  '-c', 'protocol.allow=never',
];

export function gitUmgebung(basis = process.env) {
  return {
    PATH: basis.PATH || '/usr/bin:/bin',
    HOME: '/nonexistent',
    LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: AUS,
    GIT_ATTR_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_LITERAL_PATHSPECS: '1',
    GIT_NO_REPLACE_OBJECTS: '1',
    // Teil-Klon: Fehlt ein Objekt, holt git es sonst selbst nach und startet dafür das Programm aus remote.*.url (ext::…).
    // protocol.allow=never reicht nicht, protocol.ext.allow=always in .git/config ist genauer und gewinnt.
    // GIT_ALLOW_PROTOCOL schlägt jede protocol.*-Einstellung („none“ ist kein Protokoll) und wirkt auch bei älterem git.
    GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: 'none',
    GIT_PAGER: 'cat',
  };
}

/** `code`: Exit-Code von git, falls es überhaupt lief. */
export class GitFehler extends Error {
  constructor(text, code = null) { super(text); this.code = code; }
}

// Ein fehlendes git und ein unbrauchbarer Arbeitsordner ergeben beim Start denselben Fehler (ENOENT).
function startFehler(repo, e) {
  if (!statSync(repo, { throwIfNoEntry: false })?.isDirectory()) return new GitFehler(`Not a folder: ${repo}`);
  return new GitFehler(e.code === 'ENOENT' ? 'git not found. Install it, or add it to the PATH.' : `git could not be started: ${e.message}`);
}

// Teil-Klon ohne die gebrauchten Objekte. git meldet je nach Version den abgeschalteten Nachlade-Versuch oder das gesperrte Protokoll.
// Bei `ls-tree -l` sieht ein beschädigtes Repo genauso aus, deshalb behauptet der Text keinen Teil-Klon. Hat das Remote die Objekte, hilft der Befehl auch dort.
export const TEIL_KLON = 'Some objects are missing here, which is normal in a partial clone (--filter=…). Schleuse never downloads anything itself. Run: git fetch --refetch --no-filter';
const FEHLT = /lazy fetching disabled|transport '[^']*' not allowed/;

// Nur lesende Befehle auf Objekten (Commits, Bäume, Blobs). Befehle, die das Arbeitsverzeichnis anfassen (status, checkout, add …),
// würden clean/smudge-Filter und fsmonitor der geprüften Konfiguration berühren – die gibt es hier nicht.
export const ERLAUBT = new Set(['diff', 'ls-tree', 'cat-file', 'rev-parse', 'merge-base']);

/**
 * Führt `git <args>` in `repo` aus. Liest höchstens `max` Bytes Ausgabe; danach wird der Prozess beendet
 * und `abgeschnitten` ist true. Wirft GitFehler bei Exit-Code ≠ 0 (außer der Abbruch kam von uns).
 */
export function git(repo, args, { max = 64 * 1024 * 1024, timeoutMs = 60000, env = gitUmgebung() } = {}) {
  if (!ERLAUBT.has(args[0])) return Promise.reject(new GitFehler(`git ${args[0]}: not allowed in the checker`));
  return new Promise((resolve, reject) => {
    let kind;
    try { kind = spawn('git', [...GIT_SCHALTER, ...args], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'], shell: false }); } catch (e) { reject(startFehler(repo, e)); return; } // z. B. ENOTDIR wirft sofort
    const teile = []; let n = 0; let abgeschnitten = false; let fehler = '';
    const timer = setTimeout(() => { kind.kill('SIGKILL'); reject(new GitFehler('git: timed out')); }, timeoutMs);
    kind.stdout.on('data', (d) => {
      if (abgeschnitten) return;
      const rest = max - n;
      if (d.length >= rest) { teile.push(d.subarray(0, rest)); n = max; abgeschnitten = true; kind.kill('SIGKILL'); return; }
      teile.push(d); n += d.length;
    });
    kind.stderr.on('data', (d) => { if (fehler.length < 400) fehler += d.toString('utf8'); });
    kind.on('error', (e) => { clearTimeout(timer); reject(startFehler(repo, e)); });
    kind.on('close', (code) => {
      clearTimeout(timer);
      if (abgeschnitten) return resolve({ bytes: Buffer.concat(teile), abgeschnitten: true });
      if (code !== 0 && FEHLT.test(fehler)) return reject(new GitFehler(TEIL_KLON, code));
      if (code !== 0) return reject(new GitFehler(`git ${args[0]} failed: ${fehler.trim().split('\n')[0] || 'exit code ' + code}`, code));
      resolve({ bytes: Buffer.concat(teile), abgeschnitten: false });
    });
  });
}

const REV_OK = /^[^\x00-\x1f\x7f-]\S*$/; // kein führendes "-" (Option), keine Steuerzeichen, kein Leerraum

/** Warum `rev-parse` scheiterte. Exit-Code 1 heißt nur „gibt es nicht“; alles andere betrifft das Repo oder git selbst. */
function revFehler(repo, rev, e) {
  if (e && e.code !== 1) {
    if (/not a git repository/.test(e.message)) return new GitFehler(`Not a git repository: ${repo}`);
    // Die globale Konfiguration bleibt mit Absicht ungelesen. Deshalb hilft der Rat nicht, den git hier selbst gibt.
    if (/dubious ownership|is owned by someone else/.test(e.message)) return new GitFehler(`git refuses to read ${repo}, because it belongs to another user. The git setting safe.directory does not help here: Schleuse ignores the global git configuration. Run it as the owner of the folder, or on a clone of your own.`);
    return e;
  }
  if (rev === 'HEAD') return new GitFehler(`HEAD has no commits yet: ${repo}`);
  return new GitFehler(`Revision not found: ${JSON.stringify(rev.slice(0, 80))}`);
}

/** Jüngster gemeinsamer Vorfahr als SHA. Exit-Code 1 ohne Text heißt: Es gibt keinen, oder der flache Klon kennt ihn nicht. */
export async function mergeBase(repo, a, b) {
  let sha = '';
  try { sha = (await git(repo, ['merge-base', a, b], { max: 1024 })).bytes.toString('utf8').trim(); } catch (e) { if (e.code !== 1) throw e; }
  if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new GitFehler('No common ancestor found. In a shallow clone (--depth, or the default of actions/checkout), run this first: git fetch --unshallow');
  return sha;
}

/** Löst eine Revision zu einer Commit-SHA auf. Nie eine Option, nie mehr als eine Zeile. */
export async function loeseRev(repo, rev) {
  if (!REV_OK.test(rev || '')) throw new GitFehler(`Invalid revision: ${JSON.stringify(String(rev).slice(0, 80))}`);
  let sha = ''; let fehler = null;
  try { sha = (await git(repo, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`], { max: 1024 })).bytes.toString('utf8').trim(); } catch (e) { fehler = e; }
  if (!/^[0-9a-f]{40,64}$/.test(sha)) throw revFehler(repo, rev, fehler);
  return sha;
}

/** Erste Bytes eines Blobs (Rohdaten, ohne Filter/textconv). */
export async function blobBytes(repo, sha, maxBytes) {
  if (!/^[0-9a-f]{40,64}$/.test(sha || '')) return null;
  const { bytes } = await git(repo, ['cat-file', 'blob', sha], { max: maxBytes });
  return bytes;
}
