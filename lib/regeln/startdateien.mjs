// Weitere Dateien, die Befehle von selbst oder nach einem Klick starten: Dev-Container, VS-Code-Workspaces, direnv, Git-Hooks,
// Build-Wrapper und native Builds.
// Reine Funktionen über Name, Status und Diff. Verglichen wird, was der Diff vom Stand davor und danach zeigt: Was auf beiden Seiten steht,
// ist nicht neu, auch wenn es eingerückt oder verschoben wurde. JSON mit Kommentaren wird in Token zerlegt, nicht mit JSON.parse gelesen:
// Ein Diff zeigt nur Ausschnitte.
import { befund } from '../befund.mjs';
import { dateiname } from '../diff.mjs';

const Q = {
  dev: 'Dev container specification: lifecycle scripts',
  ws: 'VS Code documentation: tasks with runOn folderOpen, multi-root workspaces',
  direnv: 'direnv documentation: .envrc is a shell script',
  hooks: 'Documentation of husky, lefthook and pre-commit',
  wrapper: 'Gradle documentation: wrapper verification, distributionSha256Sum',
  nativ: 'npm documentation: scripts (binding.gyp); Cargo documentation: build scripts',
};

/**
 * Der Diff als Abschnitte mit beiden Seiten: [{ ab, vor: [{ zeile, text }], nach: [{ zeile, text }] }]. Ohne Patch zählt `added` als neu.
 * `umbruch`: Zeichen, die das Format außer \n als Zeilenende liest. Ein Kommentar endet dort, der Diff zeigt aber nur eine Zeile.
 */
export function seiten(datei, added, umbruch = /\r/) {
  const teile = (zeile, text) => text.split(umbruch).map((t) => ({ zeile, text: t }));
  if (!datei.patch) return [{ ab: 1, vor: [], nach: added.flatMap((a) => teile(a.zeile, a.text)) }];
  const out = [];
  let alt = 0; let neu = 0;
  for (const roh of datei.patch.split('\n')) {
    const kopf = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(roh);
    if (kopf) { alt = Number(kopf[1]); neu = Number(kopf[2]); out.push({ ab: neu, vor: [], nach: [] }); continue; }
    const a = out.at(-1);
    if (!a || roh.startsWith('\\')) continue;
    const text = roh.slice(1);
    if (!roh.startsWith('+')) for (const t of teile(alt++, text)) a.vor.push(t);
    if (!roh.startsWith('-')) for (const t of teile(neu++, text)) a.nach.push(t);
  }
  return out;
}

/** Einträge, die nur der neue Stand hat. `lies(zeilen, ab)` liefert [{ id, … }] für eine Seite eines Abschnitts. */
function neueEintraege(abschnitte, lies) {
  const alt = new Set(abschnitte.flatMap((a) => lies(a.vor, a.ab)).map((e) => e.id));
  const gesehen = new Set();
  return abschnitte.flatMap((a) => lies(a.nach, a.ab)).filter((e) => !alt.has(e.id) && !gesehen.has(e.id) && gesehen.add(e.id));
}

// ---------- JSON mit Kommentaren, auch als Ausschnitt ----------

// Eine Zeichenkette endet spätestens mit der Zeile, ein offener Kommentar mit dem Ausschnitt.
const TOKEN = /"[^"\\\n]*(?:\\.[^"\\\n]*)*"?|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|[{}[\],:]|[^\s"{}[\],:/]+|\/|\n/g;

function alsWert(roh) {
  try { return JSON.parse(roh); } catch { return roh.slice(1).replace(/"$/, '').replace(/\\u([0-9a-f]{4})/gi, (t, h) => String.fromCharCode(parseInt(h, 16))); }
}

/** Token ohne Kommentare: { t } für Zeichen und Zahlen, { t, s } für Zeichenketten (s ohne Escapes), dazu die Zeile. */
function token(zeilen, text) {
  const out = [];
  let nr = zeilen.length - text.split('\n').length; // `text` ist das Ende der Zeilen
  for (const [t] of text.matchAll(TOKEN)) {
    if (t === '\n') { nr++; continue; }
    if (t.startsWith('//')) continue;
    if (t.startsWith('/*')) { nr += t.split('\n').length - 1; continue; }
    if (t[0] !== '"') { out.push({ t, zeile: zeilen[nr].zeile }); continue; }
    const s = alsWert(t);
    out.push({ t: JSON.stringify(s), s, zeile: zeilen[nr].zeile });
  }
  return out;
}

/** Ein Ausschnitt kann mitten in einem Kommentar beginnen. Dann zählt auch, was nach dessen Ende steht. */
function lesarten(zeilen, ab) {
  const text = zeilen.map((z) => z.text).join('\n');
  const ende = ab > 1 ? text.indexOf('*/') : -1;
  return [token(zeilen, text), ...(ende >= 0 ? [token(zeilen, text.slice(ende + 2))] : [])];
}

const AUF = new Set(['{', '[']);
const ZU = new Set(['}', ']']);

/** Index hinter dem Wert, der bei `i` beginnt; eine offene Klammer reicht bis zum Ende des Ausschnitts. */
function wertEnde(tk, i) {
  let tiefe = 0;
  for (let k = i; k < tk.length; k++) {
    if (AUF.has(tk[k].t)) tiefe++;
    else if (ZU.has(tk[k].t)) { if (--tiefe <= 0) return tiefe < 0 ? k : k + 1; } else if (!tiefe) return k + 1;
  }
  return tk.length;
}
const kurz = (tk) => tk.map((x) => x.t).join('').slice(0, 400);

// ---------- autostart/devcontainer ----------

const DEVCONTAINER = /(?:^|\/)\.?devcontainer\.json$/i;
const DEV_BEFEHLE = new Map([
  ['initializeCommand', 'on your own machine, before the container starts'],
  ['onCreateCommand', 'when the container is created'],
  ['updateContentCommand', 'when the container is created or its content is updated'],
  ['postCreateCommand', 'after the container is created'],
  ['postStartCommand', 'at every start of the container'],
  ['postAttachCommand', 'every time an editor attaches'],
]);

function devBefehle(zeilen, ab) {
  const out = [];
  for (const tk of lesarten(zeilen, ab)) {
    for (let i = 0; i < tk.length; i++) {
      if (!DEV_BEFEHLE.has(tk[i].s) || tk[i + 1]?.t !== ':') continue;
      const ende = wertEnde(tk, i + 2);
      const wert = tk.slice(i + 2, ende);
      if (wert.some((x) => x.s) || !wert.length) out.push({ id: JSON.stringify([tk[i].s, ...wert.map((x) => x.t)]), name: tk[i].s, befehl: wert.length === 1 ? wert[0].s : kurz(wert), zeile: tk[i].zeile });
      i = Math.max(i + 1, ende - 1);
    }
  }
  return out;
}

function pruefeDevcontainer(datei, added) {
  const neu = neueEintraege(seiten(datei, added), devBefehle);
  if (!neu.length) return [];
  // Der Befehl auf dem eigenen Rechner zuerst: Er steht dann auch im Auszug.
  neu.sort((a, b) => (b.name === 'initializeCommand') - (a.name === 'initializeCommand'));
  const eigener = neu[0].name === 'initializeCommand';
  return [befund({ regel: 'autostart/devcontainer', stufe: 'warn', datei: datei.filename, zeile: neu[0].zeile, text: `${neu[0].name}: ${neu[0].befehl}`, quelle: Q.dev,
    warum: eigener
      ? 'initializeCommand runs ON YOUR OWN MACHINE, not in the container, as soon as someone opens the project in its dev container. Read the command before you do that.'
      : 'The dev container runs this by itself when it is created, started or attached to. Read the command before you open the project in the container.',
    details: neu.map((e) => `${e.name} (${DEV_BEFEHLE.get(e.name)}): ${e.befehl}`) })];
}

// ---------- autostart/code-workspace ----------

const WORKSPACE = /\.code-workspace$/i;
const MAX_TASKS = 50; // darüber zählt alles als neu, sonst kostet eine präparierte Datei quadratisch viel Zeit

function workspaceStarts(zeilen, ab) {
  const out = [];
  for (const tk of lesarten(zeilen, ab)) {
    const offen = []; // Anfänge der offenen Klammern
    const tasks = new Map(); // Anfang des Tasks → Zeile von runOn
    const fertig = (von, bis, zeile) => {
      if (out.length >= MAX_TASKS) { out.push({ id: Symbol('voll'), was: 'Task that runs when the folder is opened', zeile }); return; }
      const teil = tk.slice(von, bis);
      const i = teil.findIndex((x, n) => x.s === 'command' && teil[n + 1]?.t === ':');
      const befehl = i < 0 ? '' : kurz(teil.slice(i + 2, wertEnde(teil, i + 2)));
      out.push({ id: teil.map((x) => x.t).join(''), was: 'Task that runs when the folder is opened', befehl, zeile });
    };
    for (let i = 0; i < tk.length && out.length <= MAX_TASKS; i++) {
      if (AUF.has(tk[i].t)) offen.push(i);
      else if (ZU.has(tk[i].t)) {
        const von = offen.pop() ?? -1; // -1: Die Klammer ging schon vor dem Ausschnitt auf
        if (tasks.has(von)) { fertig(Math.max(von, 0), i + 1, tasks.get(von)); tasks.delete(von); }
      } else if (tk[i + 1]?.t === ':' && tk[i].s === 'runOn' && /^folderopen$/i.test(tk[i + 2]?.s ?? '')) {
        // runOn steht in runOptions, das im Task steht: zwei Klammern weiter außen.
        tasks.set(offen.at(-2) ?? -1, tk[i].zeile);
      } else if (tk[i + 1]?.t === ':' && tk[i].s === 'task.allowAutomaticTasks' && /^on$/i.test(tk[i + 2]?.s ?? '')) {
        out.push({ id: 'allowAutomaticTasks', was: 'Setting task.allowAutomaticTasks: "on"', befehl: '', zeile: tk[i].zeile });
      }
    }
    for (const [von, zeile] of tasks) fertig(Math.max(von, 0), tk.length, zeile); // am Ende des Ausschnitts noch offen
  }
  return out;
}

function pruefeWorkspace(datei, added) {
  const neu = neueEintraege(seiten(datei, added), workspaceStarts);
  if (!neu.length) return [];
  return [befund({ regel: 'autostart/code-workspace', stufe: 'warn', datei: datei.filename, zeile: neu[0].zeile, text: neu.find((e) => e.befehl)?.befehl ?? '', quelle: Q.ws,
    warum: 'This workspace file starts a task when it is opened in VS Code, or allows tasks to start without asking. Read what the task runs before you open the file.',
    details: neu.map((e) => (e.befehl ? `${e.was}: ${e.befehl}` : e.was)) })];
}

// ---------- autostart/direnv ----------

const pruefeDirenv = (datei, added) => [befund({ regel: 'autostart/direnv', stufe: 'warn', datei: datei.filename, zeile: added[0]?.zeile ?? null, text: added.find((a) => a.text.trim())?.text ?? '', quelle: Q.direnv,
  warum: 'direnv runs .envrc as a shell script every time someone enters this folder in a terminal, once they have allowed it. Read it before you run "direnv allow".' })];

// ---------- autostart/git-hooks (nur Änderungen) ----------

const HOOK_ORDNER = /(?:^|\/)\.(?:husky|githooks)\/(?!(?:.*\/)?(?:\.gitignore|[^/]*\.(?:md|txt))$)./i;
const LEFTHOOK = /(?:^|\/)\.?lefthook(?:-local)?\.(?:ya?ml|toml|jsonc?)$/i;
const PRE_COMMIT = /(?:^|\/)\.pre-commit-config\.ya?ml$/i;
// Was YAML-Leser außer \n als Zeilenende nehmen.
const YAML_UMBRUCH = /[\r\x85\u2028\u2029]/;
const WANN_HOOKS = 'Git hooks run by themselves at the next commit, push or checkout, once they are set up (husky does that during npm install).';

// Derselbe Name in einem anderen Unterordner kann aus einem abgelegten Skript einen Hook machen.
const hookOrt = (p) => /(?:^|\/)(\.(?:husky|githooks)\/[\s\S]*)$/i.exec(p)?.[1] ?? dateiname(p);

const ohneKommentare = (zeilen) => zeilen.filter((z) => z.text.trim() && !/^\s*#/.test(z.text));

function pruefeHookDatei(datei, added) {
  const erste = added.find((a) => a.text.trim() && !a.text.startsWith('#!'));
  return [befund({ regel: 'autostart/git-hooks', stufe: 'warn', datei: datei.filename, zeile: erste?.zeile ?? null, text: erste?.text ?? '', quelle: Q.hooks,
    warum: `New or changed file in a folder for git hooks. ${WANN_HOOKS} Read what it runs.` })];
}

function pruefeLefthook(datei, added) {
  const neu = neueEintraege(seiten(datei, added, YAML_UMBRUCH), (zeilen) => ohneKommentare(zeilen).map((z) => ({ id: z.text.trim(), ...z })));
  if (!neu.length) return [];
  return [befund({ regel: 'autostart/git-hooks', stufe: 'warn', datei: datei.filename, zeile: neu[0].zeile, text: (neu.find((e) => /\brun\b/.test(e.text)) ?? neu[0]).text, quelle: Q.hooks,
    warum: `The configuration of lefthook changed. ${WANN_HOOKS} Read the commands under "run" and any remote configuration.` })];
}

const REPO = /^["']?repo["']?\s*:\s*["']?([^\s"',}\]]+)/;
const REPO_IN_KLAMMERN = /[[{,]\s*["']?repo["']?\s*:\s*["']?([^\s"',}\]]+)/g;
const ENTRY = /(?:^|[{,])\s*(?:-\s+)*["']?entry["']?\s*:/;
const SCHLUESSEL = /^(\s*(?:-\s+)*)["']?([\w-]+)["']?\s*:(?:\s|$)/;
// Felder eines lokalen Hooks, die nur bestimmen, wie er heißt und welche Dateien er bekommt.
const OHNE_BEFEHL = new Set(['name', 'description', 'files', 'exclude', 'types', 'types_or', 'exclude_types', 'verbose']);

/** Adresse einer Quelle: `id` zum Vergleichen, `name` für den Bericht, ohne Zugangsdaten und Query. */
function quelle(roh) {
  if (roh.length > 500) return { id: roh, name: 'a very long address' };
  let u = null;
  try { u = new URL(roh); } catch { /* z. B. git@host:pfad oder ein Ordner */ }
  if (!u || !/^(?:https?|ssh|git):$/.test(u.protocol)) return { id: roh, name: roh.replace(/^.*@/, '').replace(/[?#].*$/, '') };
  const name = `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '').replace(/\.git$/, '')}`;
  return { id: name + u.search, name };
}

/** Hook-Quellen und Befehle lokaler Hooks. YAML wird zeilenweise gelesen; `repo` ist null, solange der Ausschnitt ihn nicht zeigt. */
function preCommitEintraege(zeilen) {
  const out = [];
  let repo = null;
  let feld = null; // { name, spalte } des Feldes, zu dem eine eingerückte Folgezeile gehört
  for (const { zeile, text } of ohneKommentare(zeilen)) {
    const inhalt = text.replace(/^\s*(?:-\s+)*/, '');
    const quellen = /^(?:[[{]|["']?repos["']?\s*:)/.test(inhalt) ? [...inhalt.matchAll(REPO_IN_KLAMMERN)] : [REPO.exec(inhalt)].filter(Boolean);
    for (const [, roh] of quellen) {
      repo = roh;
      if (['local', 'meta', 'builtin'].includes(repo)) continue; // meta und builtin: eingebaute Prüfungen von pre-commit
      const { id, name } = quelle(roh);
      out.push({ id: `repo ${id}`, was: `New source of hooks: ${name}`, zeile });
    }
    const einzug = text.search(/\S/);
    const s = SCHLUESSEL.exec(text);
    // Unter „hooks:“ stehen eingerückt neue Felder, unter „exclude: |“ nur Text.
    const folgezeile = feld && einzug > feld.spalte && (!s || feld.name === 'entry' || OHNE_BEFEHL.has(feld.name));
    if (!folgezeile) feld = s ? { name: s[2], spalte: s[1].length } : null;
    const lokal = repo === 'local' && !quellen.length;
    // `entry` überschreibt auch bei fremden Hooks den Befehl. Eine Zeile wie „hooks:“ sagt allein nichts.
    if (!/:\s*$/.test(text) && (ENTRY.test(text) || feld?.name === 'entry' || (lokal && !OHNE_BEFEHL.has(feld?.name)))) out.push({ id: `hook ${inhalt.trim()}`, was: `Hook command: ${inhalt.trim()}`, zeile });
  }
  return out;
}

function pruefePreCommit(datei, added) {
  const neu = neueEintraege(seiten(datei, added, YAML_UMBRUCH), preCommitEintraege);
  if (!neu.length) return [];
  return [befund({ regel: 'autostart/git-hooks', stufe: 'warn', datei: datei.filename, zeile: neu[0].zeile, text: neu[0].was, quelle: Q.hooks,
    warum: 'pre-commit gets a new source of hooks, or a hook with its own command. Hooks run by themselves at the next commit, once "pre-commit install" was called. Check the source and the command.',
    details: neu.map((e) => e.was) })];
}

const pruefeHooks = (datei, added) => (PRE_COMMIT.test(datei.filename) ? pruefePreCommit : LEFTHOOK.test(datei.filename) ? pruefeLefthook : pruefeHookDatei)(datei, added);

// ---------- autostart/build-wrapper (nur Änderungen) ----------

const WRAPPER_JAR = /(?:^|\/)(?:gradle|maven)-wrapper\.jar$/i;
const WRAPPER = /(?:^|\/)(?:gradle\/wrapper\/gradle-wrapper|\.mvn\/wrapper\/maven-wrapper)\.properties$/i;
const ADRESSEN = ['distributionUrl', 'wrapperUrl'];
const SUMMEN = ['distributionSha256Sum', 'wrapperSha256Sum'];
const OFFIZIELL = new Set(['services.gradle.org', 'downloads.gradle.org', 'repo.maven.apache.org', 'repo1.maven.org']);
// Dort liegen Dateien vieler Besitzer unter einem Host: Besitzer und Repo gehören zur Herkunft.
const VIELE_BESITZER = new Set(['github.com', 'raw.githubusercontent.com', 'gitlab.com', 'bitbucket.org']);

const ohneMaske = (t) => t.replace(/\\(?:u([0-9a-f]{4})|([\s\S]))/gi, (m, h, z) => (h ? String.fromCharCode(parseInt(h, 16)) : z));

/** Java-Properties: `\` am Ende setzt die Zeile fort, `#` und `!` sind Kommentare, der letzte gleiche Schlüssel gilt. */
function leseProperties(zeilen) {
  const out = new Map();
  for (let i = 0; i < zeilen.length; i++) {
    const { zeile } = zeilen[i];
    let text = zeilen[i].text.trimStart();
    if (!text || /^[#!]/.test(text)) continue;
    const teile = [];
    while (/\\*$/.exec(text.slice(-50))[0].length % 2 && i + 1 < zeilen.length) { teile.push(text.slice(0, -1)); text = zeilen[++i].text.trimStart(); }
    const m = /^([^\\=:\s]*(?:\\.[^\\=:\s]*)*)\s*[=:]?\s*(.*)$/s.exec(teile.join('') + text);
    if (m) out.set(ohneMaske(m[1]), { wert: ohneMaske(m[2]).trim(), zeile });
  }
  return out;
}

/** Woher ein Wrapper lädt, zum Vergleichen und Anzeigen. Nie mit Zugangsdaten oder vollem Pfad. */
function herkunft(wert) {
  let u = null;
  try { u = new URL(wert); } catch { /* relativer Pfad oder keine Adresse */ }
  if (!u || !/^https?:$/.test(u.protocol)) return { id: wert, name: 'something other than a web address', offiziell: false };
  const name = (u.protocol === 'http:' ? 'http://' : '') + u.host + (VIELE_BESITZER.has(u.hostname) ? u.pathname.split('/').slice(0, 3).join('/') : '');
  return { id: name, name, offiziell: OFFIZIELL.has(name) };
}

function pruefeWrapper(datei, added) {
  const melde = (warum, details = [], zeile = null) => [befund({ regel: 'autostart/build-wrapper', stufe: 'warn', datei: datei.filename, zeile, warum, details, quelle: Q.wrapper })];
  const abschnitte = seiten(datei, added);
  const vor = leseProperties(abschnitte.flatMap((a) => a.vor));
  const nach = leseProperties(abschnitte.flatMap((a) => a.nach));
  const details = []; let zeile = null;
  for (const k of ADRESSEN) {
    const neu = nach.get(k); const alt = vor.get(k);
    if (!neu || neu.wert === alt?.wert) continue;
    const h = herkunft(neu.wert); const a = alt ? herkunft(alt.wert) : null;
    if (a ? a.id === h.id || (a.offiziell && h.offiziell) : h.offiziell) continue;
    zeile ??= neu.zeile;
    details.push(a ? `${k}: now from ${h.name}, before from ${a.name}` : `${k}: from ${h.name}`);
  }
  for (const k of SUMMEN) if (vor.get(k)?.wert && !nach.get(k)?.wert) details.push(`${k}: the checksum was removed`);
  if (!details.length) return [];
  return melde('The build wrapper downloads a build tool and runs it at the next build (gradlew, mvnw). This change moves the download to another place or removes the checksum that protects it. Check the address, and ask for the checksum.', details, zeile);
}

const pruefeWrapperJar = (datei) => [befund({ regel: 'autostart/build-wrapper', stufe: 'warn', datei: datei.filename, quelle: Q.wrapper,
  warum: 'New or changed wrapper jar. gradlew and mvnw run this program at every build, and a diff cannot show what is in it. Compare its SHA-256 with the one the project publishes, or create it again yourself.' })];

// ---------- autostart/native-build (nur Änderungen) ----------

const GYP = /(?:^|\/)binding\.gyp$/;
// src/build.rs ist ein gewöhnliches Modul: Cargo sucht das Build-Skript neben Cargo.toml.
const BUILD_RS = /(?<!(?:^|\/)src\/)(?<![^/])build\.rs$/;

const pruefeNativ = (datei) => [befund({ regel: 'autostart/native-build', stufe: 'info', datei: datei.filename, quelle: Q.nativ,
  warum: GYP.test(datei.filename)
    ? 'New binding.gyp. npm then runs node-gyp at every install, also without an install script in package.json. Read which commands and sources it names.'
    : 'New build.rs. Cargo compiles and runs it before every build of this package, also when an editor only analyses the code. Read what it does.' })];

// ---------- Auswahl ----------

/** `name` passt auf den Pfad; `pruefe` urteilt über den Diff. `nurName`: Der Inhalt spielt keine Rolle. `nurNeu`: Änderungen an einer vorhandenen Datei zählen nicht. */
const ARTEN = [
  { regel: 'autostart/devcontainer', name: (p) => DEVCONTAINER.test(p), pruefe: pruefeDevcontainer, quelle: Q.dev },
  { regel: 'autostart/code-workspace', name: (p) => WORKSPACE.test(p), pruefe: pruefeWorkspace, quelle: Q.ws },
  { regel: 'autostart/direnv', name: (p) => /(?:^|\/)\.envrc$/.test(p), pruefe: pruefeDirenv, quelle: Q.direnv },
  { regel: 'autostart/git-hooks', nurAenderung: true, name: (p) => [HOOK_ORDNER, LEFTHOOK, PRE_COMMIT].some((r) => r.test(p)), pruefe: pruefeHooks, quelle: Q.hooks },
  { regel: 'autostart/build-wrapper', nurAenderung: true, nurName: true, name: (p) => WRAPPER_JAR.test(p), pruefe: pruefeWrapperJar, quelle: Q.wrapper },
  { regel: 'autostart/build-wrapper', nurAenderung: true, name: (p) => WRAPPER.test(p), pruefe: pruefeWrapper, quelle: Q.wrapper },
  { regel: 'autostart/native-build', nurAenderung: true, nurName: true, nurNeu: true, name: (p) => GYP.test(p) || BUILD_RS.test(p), pruefe: pruefeNativ, quelle: Q.nativ },
];

/** `added`: alle neuen Zeilen; ohne Patch der ganze Inhalt, falls er geladen wurde. */
export function pruefeStartdateien(datei, added, kontext = {}) {
  const pfad = datei.filename;
  const art = ARTEN.find((a) => a.name(pfad));
  if (!art || datei.status === 'removed' || (art.nurAenderung && kontext.scan)) return [];
  const melde = (warum) => [befund({ regel: art.regel, stufe: 'warn', datei: pfad, warum, quelle: art.quelle })];
  const vorher = datei.status === 'renamed' || datei.status === 'copied' ? datei.previous_filename ?? '' : null;
  const schonSo = vorher !== null && art.name(vorher) && hookOrt(vorher) === hookOrt(pfad); // höchstens in einen anderen Ordner verschoben
  const gleich = schonSo && !(datei.changes || datei.additions || datei.deletions);
  if (gleich && !datei.patch) return [];
  if (art.nurNeu && datei.status !== 'added' && (vorher === null || schonSo)) return [];
  if (art.nurName) return art.pruefe(datei, added);
  if (vorher !== null && !schonSo) {
    return melde('A file was renamed or copied to this name. From now on a tool runs what it contains, and the diff does not show all of it. Read the whole file.');
  }
  if (!datei.patch && !added.length) return melde('This file can start commands, but there is no diff to check (binary, too large, or only the file mode changed). Read it by hand.');
  return art.pruefe(datei, added);
}
