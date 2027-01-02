import { parsePatch, endung, dateiname, saeuberePfad } from '../diff.mjs';
import { pruefeAnhang } from './anhang.mjs';
import { pruefeMarker } from './marker.mjs';
import { pruefeTarnung, pruefeBase64, pruefeUnsichtbar, pruefeKettenLader, MAGIC } from './tarnung.mjs';
import { pruefeAutostart, aendertTscAufloesung, istTasksDatei, tasksSymlink } from './autostart.mjs';
import { pruefeStartdateien, pruefeStartlinks } from './startdateien.mjs';
import { pruefeProjekt } from './projekt.mjs';
import { pruefeAgent } from './agent.mjs';
import { brauchtGanz, standVorher, alsText, GANZ_MAX } from './ganz.mjs';
import { pruefeLieferkette, rcBrauchtGanz } from './lieferkette.mjs';
import { pruefeDatenende, pruefeEnde } from './datenende.mjs';
import { istCode, istGeneriert, istKonfig, istProsa } from './hilfen.mjs';
import { befund, originalName, STUFEN } from '../befund.mjs';

// `stufe` ist die übliche; `min` und `max` stehen dabei, wenn die Regel je nach Fall milder oder strenger meldet.
export const REGELN = [
  { id: 'appended/padding', stufe: 'block', min: 'warn', text: 'Code behind long whitespace padding inside a line (warn without code tokens)' },
  { id: 'appended/huge-line', stufe: 'block', min: 'warn', text: 'Huge obfuscated line with execution tokens in a config or source file' },
  { id: 'appended/global-tag', stufe: 'block', min: 'warn', text: 'global.x=\'8-270-2\' version tag or global[…]=require/module' },
  { id: 'marker/*', stufe: 'block', text: 'Known PolinRider literals (3 variants, seeds, XOR keys, C2 addresses and hosts, scripts)' },
  { id: 'marker/blockchain-dead-drop', stufe: 'warn', text: 'Query for the latest transactions of a fixed TRON/Aptos address (dead-drop pattern)' },
  { id: 'disguise/magic-bytes', stufe: 'block', min: 'warn', text: 'Font or image whose first bytes do not match its extension (block for text or JS content, else warn)' },
  { id: 'disguise/data-after-end', stufe: 'warn', min: 'info', text: 'Data behind the end of an image or font (info when it is neither text nor code)' },
  { id: 'disguise/base64-block', stufe: 'warn', text: 'Large Base64 block in a source file' },
  { id: 'disguise/invisible', stufe: 'warn', text: 'At least 16 invisible characters in a row (variation selectors, tags, private use area, zero width)' },
  { id: 'disguise/chain-loader', stufe: 'warn', text: 'Code reads a blockchain transaction, decodes hex and starts code or a program' },
  { id: 'autostart/vscode-task', stufe: 'block', min: 'warn', text: '.vscode/tasks.json with runOn: folderOpen and a command (warn for a plain tsc watcher)' },
  { id: 'autostart/vscode-settings', stufe: 'warn', text: 'Workspace setting turns on automatic tasks' },
  { id: 'autostart/idea', stufe: 'warn', text: 'JetBrains startup configuration changed' },
  { id: 'autostart/agent-config', stufe: 'warn', text: 'AI agent (Claude Code, Cursor): new or changed hook, MCP server or settings command that starts by itself' },
  { id: 'autostart/devcontainer', stufe: 'warn', text: 'New or changed lifecycle command in devcontainer.json (initializeCommand runs on your own machine)' },
  { id: 'autostart/code-workspace', stufe: 'warn', text: 'A *.code-workspace file with a task that runs on open, or with automatic tasks turned on' },
  { id: 'autostart/direnv', stufe: 'warn', text: 'New or changed .envrc, a shell script that direnv runs when someone enters the folder' },
  { id: 'autostart/git-hooks', stufe: 'warn', text: 'New or changed git hook (.husky, .githooks, lefthook), or a new source or command for pre-commit' },
  { id: 'autostart/build-wrapper', stufe: 'warn', text: 'Gradle or Maven wrapper: download from another host, removed checksum, or a new or changed wrapper jar' },
  { id: 'autostart/native-build', stufe: 'info', text: 'New binding.gyp or build.rs, which npm or Cargo runs by itself' },
  { id: 'autostart/npm-lifecycle', stufe: 'warn', max: 'block', text: 'New or changed install/prepare script in package.json (block for pipe-to-shell)' },
  { id: 'autostart/pipe-to-shell', stufe: 'warn', min: 'info', text: 'Download by curl/wget/iwr run straight in sh/iex' },
  { id: 'project/workflow-pwn-request', stufe: 'block', min: 'warn', text: 'pull_request_target plus checkout of the PR head (warn if only possible)' },
  { id: 'project/workflow-from-fork', stufe: 'warn', text: 'Workflow file changed from a fork' },
  { id: 'project/gitignore-hide', stufe: 'warn', text: '.gitignore hides scripts of the campaign' },
  { id: 'project/new-script-in-root', stufe: 'warn', text: 'New shell or batch script in the repository root' },
  { id: 'supply-chain/lock-without-manifest', stufe: 'info', text: 'Lockfile changes packages while no package.json in the same project tree changes' },
  { id: 'supply-chain/source-changed', stufe: 'block', min: 'warn', text: 'Existing package changes its source in the lockfile (registry, git, file) or its integrity value at the same version (warn for new packages)' },
  { id: 'supply-chain/direct-from-git-or-url', stufe: 'warn', text: 'New or changed dependency given as a git URL, HTTP tarball or path outside the repository' },
  { id: 'supply-chain/install-script', stufe: 'warn', text: 'Package in the lockfile gains an install script (hasInstallScript/requiresBuild)' },
  { id: 'supply-chain/registry-redirected', stufe: 'block', min: 'info', text: '.npmrc/.yarnrc* with another registry, a redirected scope, or TLS or checksums turned off (info for the npm registry)' },
  { id: 'supply-chain/similar-name', stufe: 'warn', text: 'New package whose name differs only slightly from an existing one' },
  { id: 'check/incomplete', stufe: 'warn', max: 'block', text: 'Part of the PR could not be checked (no diff, 3000-file limit, blob not loadable)' },
];

export const BINAER_ENDUNGEN = new Set(Object.keys(MAGIC).filter((k) => MAGIC[k]));
export const MAX_BLOBS = 300;
export const BLOB_KOPF = 256 * 1024;      // für Magic-Bytes reichen die ersten Bytes
export const BLOB_CODE = 5 * 1024 * 1024; // Code ohne Diff wird ganz geprüft – der Payload hängt am Ende
export const BLOB_BUDGET = 50 * 1024 * 1024; // Summe aller geladenen Bytes pro Lauf – gegen Actions-Minuten-Fraß
export const MANIFEST_MAX = 1024 * 1024; // package.json ganz lesen, um den Basis-Stand exakt zu rekonstruieren
const DATEN = new Set(['json', 'yml', 'yaml']); // Code-Endungen, hinter denen nichts Ausführbares steht
const BILD = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'ico']);

// Leere Datei (SHA-1 und SHA-256): kein Diff, aber auch nichts zu prüfen.
const LEERER_BLOB = new Set(['e69de29bb2d1d6434b8b29ae775ad8c2e48c5391', '473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813']);

const Q_UNVOLL = 'GitHub API limits: at most 3000 files per PR, no patch for very large or binary diffs';
const unvoll = (datei, warum, stufe = 'warn') => befund({ regel: 'check/incomplete', stufe, datei, warum, quelle: Q_UNVOLL });

// Welche Regeln eine Datei treffen, hängt auch am Namen. Regeln, die schon ganze Dateien lesen (brauchtGanz, rcBrauchtGanz), stehen hier nicht.
// Auch nicht: Code, der aus dist/ oder vendor/ herauszieht. Dort käme nur ein warn dazu, und ein großer Umzug sprengte den Blob-Deckel.
const NACH_NAMEN = [istCode, istKonfig, (p) => !istProsa(p), (p) => dateiname(p) === 'package.json', (p) => dateiname(p) === '.gitignore',
  (p) => /(?:^|\/)\.vscode\/settings\.json$/i.test(p), (p) => /(?:^|\/)\.idea\/.*\.xml$/i.test(p)];
/** Umbenannt, und mit dem neuen Namen gilt eine Regel mehr: Der Inhalt wurde dafür nie geprüft, also zählt er ganz als neu, nicht nur der Diff. */
const neuDurchNamen = (d) => (d.status === 'renamed' || d.status === 'copied') && NACH_NAMEN.some((r) => r(d.filename) && !r(d.previous_filename ?? ''));

// Wer zuerst dran ist, wenn der Blob-Deckel greift: Code ohne Diff, dann Fonts und andere Binärformate, Bilder zuletzt.
// So kann ein Angreifer die Reihenfolge nicht über Dateinamen steuern.
export function risiko(datei) {
  const ext = endung(datei.filename);
  if ((!datei.patch && istCode(datei.filename)) || brauchtGanz(datei.filename) || rcBrauchtGanz(datei)) return 0;
  if (BINAER_ENDUNGEN.has(ext)) return BILD.has(ext) ? 2 : 1;
  return neuDurchNamen(datei) ? 0 : 2;
}

/**
 * Prüft eine Liste geänderter Dateien im Format der GitHub-API (/pulls/{n}/files):
 * { filename, status, additions, deletions, patch?, sha }.
 * `ladeBytes(datei, maxBytes)` liefert die ersten maxBytes einer Datei (oder null) – injizierbar, damit Tests ohne Netz laufen.
 * `kontext.ungelesen`: Einträge ohne lesbaren Inhalt ({ filename }, im lokalen Modus Symlinks und Submodule); nur ihr Name wird beachtet.
 * Fail-closed: Was nicht geprüft werden konnte, wird als Befund gemeldet (block bei Code und Fonts, warn bei Bildern).
 */
export async function pruefeDateien(dateien, { ladeBytes = async () => null, kontext = {}, maxBlobs = MAX_BLOBS, budget = BLOB_BUDGET, dateiLimit = 3000 } = {}) {
  const befunde = [];
  const hinweise = [];
  // Einzeln statt push(...liste): Bei sehr vielen Treffern sprengen die Argumente den Stack.
  const dazu = (liste) => { for (const b of liste) befunde.push(b); };
  let blobs = 0;
  let geladen = 0;
  if (dateien.length >= dateiLimit) befunde.push(unvoll('(PR)', dateiLimit === 3000 ? 'GitHub returns at most 3000 files per PR, so the check is incomplete.' : `More than ${dateiLimit} files, so the check is incomplete.`, 'block'));
  if (kontext.erwarteteDateien && kontext.erwarteteDateien > dateien.length) befunde.push(unvoll('(PR)', `The PR reports ${kontext.erwarteteDateien} changed files, the API returned ${dateien.length}.`, 'block'));

  const holeBytes = async (datei, maxBytes) => {
    const ext = endung(datei.filename);
    const ernst = risiko(datei) < 2 ? 'block' : 'warn';
    if (blobs >= maxBlobs) { befunde.push(unvoll(datei.filename, `More than ${maxBlobs} files to load whole; this one was not loaded.`, ernst)); return undefined; }
    if (geladen >= budget) { befunde.push(unvoll(datei.filename, `Budget of ${Math.round(budget / 1048576)} MB of loaded content used up; this file was not checked.`, ernst)); return undefined; }
    blobs++;
    try {
      const grenze = Math.min(maxBytes, budget - geladen); // Dateilimit oder Rest des Budgets, was zuerst greift
      const bytes = await ladeBytes(datei, grenze);
      if (bytes == null) { befunde.push(unvoll(datei.filename, 'Content could not be loaded (no blob or no response).', ernst)); return undefined; }
      geladen += bytes.length;
      if (bytes.length >= grenze && !BINAER_ENDUNGEN.has(ext)) {
        // Generierte Daten (Lockfiles, JSON in dist/) sind oft riesig → warn. Code über dem Limit → block, auch gebauter: Er läuft genauso.
        befunde.push(unvoll(datei.filename, `File is larger than ${Math.round(grenze / 1024)} KB; the end was not checked, and that is where PolinRider appends its loader.`, istGeneriert(datei.filename) && DATEN.has(ext) ? 'warn' : 'block'));
      }
      return bytes;
    } catch (e) {
      befunde.push(unvoll(datei.filename, `Content not loadable: ${e.message}`, ernst));
      return undefined;
    }
  };

  const tscUnsicher = aendertTscAufloesung([...dateien, ...(kontext.ungelesen || [])]);
  for (const { filename } of kontext.ungelesen || []) if (istTasksDatei(filename)) befunde.push(tasksSymlink(filename));
  dazu(pruefeStartlinks(kontext.ungelesen, kontext));
  const reihenfolge = [...dateien].sort((a, b) => risiko(a) - risiko(b));
  const alsZeilen = (text) => text.split('\n').map((t, i) => ({ zeile: i + 1, text: t }));
  const rcGanz = new Map();
  const vorab = new Map(); // Datei → Ergebnis von pruefeEnde, wenn sie hier schon ganz geladen wurde (null: nicht geladen)
  const ohneInhalt = []; // Dateien ohne Diff, deren Typ keine Regel ganz liest
  const pruefeEine = async (datei) => {
    if (datei.status === 'removed') return;
    let d = datei; // für die Regeln: ohne Diff, sobald der ganze Inhalt als neu gilt
    const pfad = datei.filename;
    let { added } = parsePatch(datei.patch || '');
    const binaer = BINAER_ENDUNGEN.has(endung(pfad));
    let ganz = null; // { kopf, vorher }: ganzer Inhalt nach und vor dem PR
    const reinerRename = datei.status === 'renamed' && !(datei.additions || 0) && !(datei.deletions || 0) && !(datei.changes || 0);
    const neuArtig = !binaer && neuDurchNamen(datei);
    // Kein Diff von GitHub (zu groß oder ein NUL-Byte → „binär“): Code-Dateien trotzdem ganz prüfen.
    if (neuArtig || (!datei.patch && !binaer && !reinerRename)) {
      if (neuArtig || istCode(pfad) || rcBrauchtGanz(datei)) {
        const bytes = await holeBytes(datei, BLOB_CODE);
        if (bytes) {
          const text = alsText(bytes);
          added = alsZeilen(text);
          d = { ...datei, patch: undefined };
          if (brauchtGanz(pfad)) ganz = { kopf: text, vorher: null };
          if (rcBrauchtGanz(datei)) rcGanz.set(datei, added);
        }
      } else if (!LEERER_BLOB.has(datei.sha)) ohneInhalt.push(saeuberePfad(pfad)); // auch bei additions = 0: so meldet GitHub „binär“
    } else if (rcBrauchtGanz(datei)) { // umbenannt: Der Diff zeigt höchstens einen Teil dessen, was ab jetzt gilt.
      const bytes = await holeBytes(datei, BLOB_CODE);
      if (bytes) rcGanz.set(datei, alsZeilen(alsText(bytes)));
    }
    if (brauchtGanz(pfad) && !ganz) {
      if (datei.status === 'added' && datei.patch) ganz = { kopf: added.map((a) => a.text).join('\n'), vorher: null };
      else if (datei.sha && (datei.patch || reinerRename)) {
        const bytes = await holeBytes(datei, GANZ_MAX);
        if (bytes) { const kopf = alsText(bytes); ganz = { kopf, vorher: standVorher(datei, kopf) }; }
      }
    }
    dazu(pruefeMarker(d, added));
    dazu(pruefeAnhang(d, added, kontext.schwellen));
    dazu(pruefeBase64(d, added, kontext.schwellen?.base64Min));
    dazu(pruefeUnsichtbar(d, added));
    dazu(pruefeKettenLader(d, added));
    dazu(pruefeAutostart(d, added, { tscUnsicher, ganz }));
    dazu(pruefeAgent(d, ganz));
    dazu(pruefeStartdateien(d, added, kontext));
    dazu(pruefeProjekt(d, added, { ...kontext, ganz }));
    if (binaer) {
      const bytes = await holeBytes(datei, BLOB_KOPF);
      if (bytes) dazu(pruefeTarnung(datei, bytes));
      if (!bytes) vorab.set(datei, null);
      else if (bytes.length < BLOB_KOPF && geladen < budget) vorab.set(datei, pruefeEnde(datei, bytes));
    }
  };
  // Der Inhalt ist Fremdmaterial: Bringt er eine Regel zum Absturz, ist diese Datei nicht geprüft, und alles andere bleibt im Bericht.
  const abgebrochen = (datei, e) => befunde.push(unvoll(datei, `The check stopped with an error (${e.message}). Read this by hand.`, 'block'));
  for (const datei of reihenfolge) {
    try { await pruefeEine(datei); } catch (e) { abgebrochen(datei.filename, e); }
  }
  if (ohneInhalt.length) {
    const rest = ohneInhalt.length - 10;
    hinweise.push(`${ohneInhalt.length} file(s) without a diff (binary, too large, or only the file mode changed), content not checked: ${ohneInhalt.slice(0, 10).join(', ')}${rest > 0 ? ` and ${rest} more` : ''}`);
  }
  // Lieferkette: dateiübergreifend, liest Diffs (nicht die ganzen Blobs) und höchstens den Kopf-Stand kleiner Manifeste.
  const ladeText = async (datei) => {
    if (!datei.sha || geladen >= budget || blobs >= maxBlobs) return null; // sonst wird aus den Hunks gelesen
    blobs++;
    const grenze = Math.min(MANIFEST_MAX, budget - geladen);
    try {
      const bytes = await ladeBytes(datei, grenze);
      if (!bytes) return null;
      geladen += bytes.length;
      return bytes.length >= grenze ? null : Buffer.from(bytes).toString('utf8');
    } catch { return null; }
  };
  try {
    const lk = await pruefeLieferkette(dateien, { ladeText, rcGanz, scan: !!kontext.scan });
    dazu(lk.befunde);
    hinweise.push(...lk.hinweise);
  } catch (e) { abgebrochen('(supply chain)', e); }
  // Bilder und Schriften bis zum Ende: eigenes Budget, Schriften zuerst.
  try {
    const de = await pruefeDatenende(reihenfolge, { ladeBytes, vorab });
    dazu(de.befunde);
    hinweise.push(...de.hinweise);
  } catch (e) { abgebrochen('(end of images and fonts)', e); }

  // Pro Datei und Regel ein Befund, und zwar der mit der höchsten Stufe. Verglichen wird der Originalname: Gesäubert können zwei Dateien gleich heißen.
  const beste = new Map();
  for (const b of befunde) {
    const k = `${b.regel}|${originalName(b)}`;
    const alt = beste.get(k);
    if (!alt || STUFEN.indexOf(b.stufe) > STUFEN.indexOf(alt.stufe)) beste.set(k, b);
  }
  return { befunde: [...beste.values()], hinweise, geprueft: dateien.length };
}

export { befund };
