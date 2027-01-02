// Weitere Dateien, die Befehle von selbst oder nach einem Klick starten: Dev-Container, VS-Code-Workspaces, direnv, Git-Hooks,
// Build-Wrapper und native Builds.
// Reine Funktionen über Name, Status und Diff. Verglichen wird, was der Diff vom Stand davor und danach zeigt: Was auf beiden Seiten steht,
// ist nicht neu, auch wenn es eingerückt oder verschoben wurde. JSON mit Kommentaren wird in Token zerlegt, nicht mit JSON.parse gelesen:
// Ein Diff zeigt nur Ausschnitte.
import { befund } from '../befund.mjs';
import { schwaerze } from './lieferkette.mjs';

const Q = {
  dev: 'Dev container specification: lifecycle scripts',
  ws: 'VS Code documentation: tasks with runOn folderOpen, multi-root workspaces',
  direnv: 'direnv documentation: .envrc is a shell script',
  hooks: 'Documentation of husky, lefthook and pre-commit',
  wrapper: 'Gradle documentation: wrapper verification, distributionSha256Sum',
  nativ: 'npm documentation: scripts (binding.gyp); Cargo documentation: build scripts',
};

// Befehle und Adressen können Zugangsdaten enthalten, und ein Bericht steht oft öffentlich im PR.
const ohneGeheimes = (t) => schwaerze(String(t).slice(0, 2000)).replace(/\b([\w-]*(?:key|secret|token|passw(?:or)?d|credential)[\w-]*\s*[=:]\s*)[^\s"',;]+/gi, '$1…');
const melde = ({ text = '', details = [], stufe = 'warn', ...rest }) => befund({ ...rest, stufe, text: ohneGeheimes(text), details: details.map(ohneGeheimes) });

/**
 * Der Diff als Abschnitte mit beiden Seiten: [{ ab, vor: [{ zeile, text }], nach: [{ zeile, text }], kommentar }]. Ohne Patch zählt `added` als neu.
 * `umbruch`: Zeichen, die das Format außer \n als Zeilenende liest. Ein Kommentar endet dort, der Diff zeigt aber nur eine Zeile.
 * `kommentar`: Eine geänderte Zeile öffnet oder schließt einen Blockkommentar.
 */
export function seiten(datei, added, umbruch = /\r/) {
  const teile = (zeile, text) => text.replace(/\r$/, '').split(umbruch).map((t) => ({ zeile, text: t }));
  if (!datei.patch) return [{ ab: 1, vor: [], nach: added.flatMap((a) => teile(a.zeile, a.text)), kommentar: false }];
  const out = [];
  let alt = 0; let neu = 0;
  for (const roh of datei.patch.split('\n')) {
    const kopf = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(roh);
    if (kopf) { alt = Number(kopf[1]); neu = Number(kopf[2]); out.push({ ab: neu, vor: [], nach: [], kommentar: false }); continue; }
    const a = out.at(-1);
    if (!a || roh.startsWith('\\')) continue;
    const text = roh.slice(1);
    if (!roh.startsWith('+')) for (const t of teile(alt++, text)) a.vor.push(t);
    if (!roh.startsWith('-')) for (const t of teile(neu++, text)) a.nach.push(t);
    if (/^[+-]/.test(roh) && /\/\*|\*\//.test(text.replace(/"[^"\\]*(?:\\.[^"\\]*)*"/g, ''))) a.kommentar = true;
  }
  return out;
}

/**
 * Einträge, die nur der neue Stand hat. `lies(zeilen, ab)` liefert [{ id, … }] für eine Seite eines Abschnitts.
 * Beginnt ein Ausschnitt mitten in der Datei und ändert er die Grenzen eines Kommentars, ist unklar, was vorher galt: Dann zählt alles als neu.
 */
function neueEintraege(abschnitte, lies) {
  const alt = new Set(abschnitte.filter((a) => a.ab <= 1 || !a.kommentar).flatMap((a) => lies(a.vor, a.ab)).map((e) => e.id));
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
  return [melde({ regel: 'autostart/devcontainer', datei: datei.filename, zeile: neu[0].zeile, text: `${neu[0].name}: ${neu[0].befehl}`, quelle: Q.dev,
    warum: eigener
      ? 'initializeCommand runs ON YOUR OWN MACHINE, not in the container, as soon as someone opens the project in its dev container. Read the command before you do that.'
      : 'The dev container runs this by itself when it is created, started or attached to. Read the command before you open the project in the container.',
    details: neu.map((e) => `${e.name} (${DEV_BEFEHLE.get(e.name)}): ${e.befehl}`) })];
}

// ---------- autostart/code-workspace ----------

const WORKSPACE = /\.code-workspace$/i;
const MAX_TASKS = 50;
const MAX_TOKEN = 200000; // Summe über alle Tasks. Was darüber liegt, zählt als neu, sonst kostet eine präparierte Datei sehr viel Zeit
const ANZEIGE = new Set(['label', 'detail', 'presentation', 'problemMatcher', 'group']);

/** Token eines ganzen Tasks ohne die Felder, die nur die Anzeige betreffen. */
function taskKern(teil) {
  const out = [];
  let tiefe = 0;
  for (let i = 0; i < teil.length; i++) {
    if (tiefe === 1 && ANZEIGE.has(teil[i].s) && teil[i + 1]?.t === ':') { i = wertEnde(teil, i + 2) - 1; continue; }
    if (AUF.has(teil[i].t)) tiefe++; else if (ZU.has(teil[i].t)) tiefe--;
    if (teil[i].t !== ',') out.push(teil[i].t);
  }
  return out.join(' ');
}

/** Alle Kommandos samt Argumenten, auch die für einzelne Betriebssysteme. */
function kommandos(teil) {
  const out = [];
  for (let i = 0; i < teil.length && out.length < 20; i++) {
    if ((teil[i].s === 'command' || teil[i].s === 'args') && teil[i + 1]?.t === ':') out.push(kurz(teil.slice(i + 2, wertEnde(teil, i + 2))));
  }
  return out.join(' ');
}

function workspaceStarts(zeilen, ab) {
  const was = 'Task that runs when the folder is opened';
  const out = [];
  for (const tk of lesarten(zeilen, ab)) {
    const offen = []; // Anfänge der offenen Klammern
    let fehlend = 0; // so viele Klammern gingen zu, die schon vor dem Ausschnitt aufgingen; -1 ist die innerste davon
    const tasks = new Map(); // Anfang des Tasks → Zeile von runOn
    let anzahl = 0; let menge = 0;
    const fertig = (start, bis, zeile) => {
      const von = Math.max(start, 0);
      menge += bis - von;
      if (++anzahl > MAX_TASKS || menge > MAX_TOKEN) { out.push({ id: Symbol('voll'), was, befehl: '', zeile }); return; }
      const teil = tk.slice(von, bis);
      out.push({ id: start < 0 ? teil.map((x) => x.t).join(' ') : taskKern(teil), was, befehl: kommandos(teil), zeile });
    };
    for (let i = 0; i < tk.length && anzahl <= MAX_TASKS && menge <= MAX_TOKEN; i++) {
      if (AUF.has(tk[i].t)) offen.push(i);
      else if (ZU.has(tk[i].t)) {
        const von = offen.length ? offen.pop() : -(++fehlend);
        if (tasks.has(von)) { fertig(von, i + 1, tasks.get(von)); tasks.delete(von); }
      } else if (tk[i + 1]?.t === ':' && tk[i].s === 'runOn' && /^folderopen$/i.test(tk[i + 2]?.s ?? '')) {
        // runOn steht in runOptions, das im Task steht: zwei Klammern weiter außen.
        tasks.set(offen.at(-2) ?? -(fehlend + 2 - offen.length), tk[i].zeile);
      } else if (tk[i + 1]?.t === ':' && tk[i].s === 'task.allowAutomaticTasks' && /^on$/i.test(tk[i + 2]?.s ?? '')) {
        out.push({ id: 'allowAutomaticTasks', was: 'Setting task.allowAutomaticTasks: "on"', befehl: '', zeile: tk[i].zeile });
      }
    }
    // Am Ende des Ausschnitts noch offen:
    for (const [von, zeile] of tasks) if (anzahl <= MAX_TASKS && menge <= MAX_TOKEN) fertig(von, tk.length, zeile);
  }
  return out;
}

function pruefeWorkspace(datei, added) {
  const neu = neueEintraege(seiten(datei, added), workspaceStarts);
  if (!neu.length) return [];
  return [melde({ regel: 'autostart/code-workspace', datei: datei.filename, zeile: neu[0].zeile, text: neu.find((e) => e.befehl)?.befehl ?? '', quelle: Q.ws,
    warum: 'This workspace file starts a task when it is opened in VS Code, or allows tasks to start without asking. Read what the task runs before you open the file.',
    details: neu.map((e) => (e.befehl ? `${e.was}: ${e.befehl}` : e.was)) })];
}

// ---------- autostart/direnv ----------

// Zuweisungen stehen nicht im Auszug: In einer .envrc sind das oft Zugangsdaten.
const pruefeDirenv = (datei, added) => {
  const zeige = added.find((a) => a.text.trim() && !/^\s*(?:#|(?:export\s+)?\w+\+?=)/.test(a.text));
  return [melde({ regel: 'autostart/direnv', datei: datei.filename, zeile: (zeige ?? added[0])?.zeile ?? null, text: zeige?.text ?? '', quelle: Q.direnv,
    warum: 'direnv runs .envrc as a shell script every time someone enters this folder in a terminal, once they have allowed it. Read it before you run "direnv allow".' })];
};

// ---------- autostart/git-hooks (nur Änderungen) ----------

const HOOK_ORDNER = /(?:^|\/)\.(?:husky|githooks)\/(?!(?:.*\/)?(?:\.gitignore|[^/]*\.(?:md|txt))$)[\s\S]/i;
const LEFTHOOK = /(?:^|\/)\.?lefthook(?:-local)?\.(?:ya?ml|toml|jsonc?)$/i;
const PRE_COMMIT = /(?:^|\/)\.pre-commit-config\.ya?ml$/i;
// Was YAML-Leser außer \n als Zeilenende nehmen.
const YAML_UMBRUCH = /[\r\x85\u2028\u2029]/;
const WANN_HOOKS = 'Git hooks run by themselves at the next commit, push or checkout, once they are set up (husky does that during npm install).';

const ohneKommentare = (zeilen) => zeilen.filter((z) => z.text.trim() && !/^\s*#/.test(z.text));

function pruefeHookDatei(datei, added) {
  const erste = added.find((a) => a.text.trim() && !a.text.startsWith('#!'));
  return [melde({ regel: 'autostart/git-hooks', datei: datei.filename, zeile: erste?.zeile ?? null, text: erste?.text ?? '', quelle: Q.hooks,
    warum: `New or changed file in a folder for git hooks. ${WANN_HOOKS} Read what it runs.` })];
}

function pruefeLefthook(datei, added) {
  const json = /\.jsonc?$/i.test(datei.filename);
  const neu = neueEintraege(seiten(datei, added, YAML_UMBRUCH), (zeilen) => ohneKommentare(zeilen).filter((z) => !json || !/^\s*\/\//.test(z.text)).map((z) => ({ id: z.text.trim(), ...z })));
  if (!neu.length) return [];
  return [melde({ regel: 'autostart/git-hooks', datei: datei.filename, zeile: neu[0].zeile, text: (neu.find((e) => /\brun\b/.test(e.text)) ?? neu[0]).text, quelle: Q.hooks,
    warum: `The configuration of lefthook changed. ${WANN_HOOKS} Read the commands under "run" and any remote configuration.` })];
}

const REPO = /^["']?repo["']?\s*:(?:\s+(.*))?$/;
const REPO_IN_KLAMMERN = /[[{,]\s*["']?repo["']?\s*:\s*["']?([^\s"',}\]]+)/g;
// Schlüssel mit Escapes („re\u0070o“) oder in der Form „? repo“ und benannte Werte (&name) liest diese Regel nicht, also meldet sie neue.
const UNKLAR = /^(?:"[^"]*\\[^"]*"\s*:|\?\s)|:\s*&\w/;
const ENTRY = /(?:^|[{,])\s*(?:-\s+)*["']?entry["']?\s*:/;
const SCHLUESSEL = /^(\s*(?:-\s+)*)["']?([\w-]+)["']?\s*:(?:\s|$)/;
const NUR_SCHLUESSEL = /^["']?[\w-]+["']?\s*:\s*$/;
// Felder eines lokalen Hooks, die nur bestimmen, wie er heißt und welche Dateien er bekommt.
const OHNE_BEFEHL = new Set(['name', 'description', 'files', 'exclude', 'types', 'types_or', 'exclude_types', 'verbose']);

/** Adresse einer Quelle: `id` zum Vergleichen, `name` für den Bericht, ohne Zugangsdaten und Query. */
function quelle(roh) {
  if (roh.length > 500) return { id: roh, name: 'a very long address' };
  let u = null;
  try { u = new URL(roh); } catch { /* z. B. git@host:pfad oder ein Ordner */ }
  if (!u || !/^(?:https?|ssh|git):$/.test(u.protocol)) return { id: roh, name: /^[/~.\\]|^(?:file|[a-z]):/i.test(roh) ? 'a local folder' : roh.replace(/^.*@/, '').replace(/[?#].*$/, '') };
  const name = `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '').replace(/\.git$/, '')}`;
  return { id: name + u.search, name };
}

/** Hook-Quellen und Befehle lokaler Hooks. YAML wird zeilenweise gelesen; `repo` ist null, solange der Ausschnitt ihn nicht zeigt. */
function preCommitEintraege(zeilen) {
  const out = [];
  let repo = null; let repoEinzug = 0;
  let feld = null; // { name, spalte } des Feldes, zu dem eine eingerückte Folgezeile gehört
  const gefunden = (roh, zeile) => {
    if (['local', 'meta', 'builtin'].includes(roh)) return; // meta und builtin: eingebaute Prüfungen von pre-commit
    const { id, name } = quelle(roh);
    out.push({ id: `repo ${id}`, was: `New source of hooks: ${name}`, zeile });
  };
  const liste = ohneKommentare(zeilen);
  for (const [i, { zeile, text }] of liste.entries()) {
    const inhalt = text.replace(/^\s*(?:-\s+)*/, '').trim();
    const einzug = text.search(/\S/);
    const s = SCHLUESSEL.exec(text);
    // Unter „hooks:“ stehen eingerückt neue Felder, unter „exclude: |“ nur Text.
    const folgezeile = feld && einzug > feld.spalte && (!s || feld.name === 'entry' || OHNE_BEFEHL.has(feld.name));
    if (!folgezeile) feld = s ? { name: s[2], spalte: s[1].length } : null;
    const block = folgezeile ? null : REPO.exec(inhalt);
    if (block) {
      const wert = /^["']?([^\s"',}\]#&*>|!][^\s"',}\]]*)/.exec(block[1] ?? '')?.[1];
      repo = wert ?? 'local'; repoEinzug = einzug; // nicht lesbar: Was folgt, zählt wie bei einem lokalen Hook
      if (wert) gefunden(wert, zeile);
      else out.push({ id: `repo? ${inhalt} ${liste[i + 1]?.text.trim()}`, was: 'New source of hooks, written in a way that is not read here', zeile });
      continue;
    }
    const geklammert = [...inhalt.matchAll(REPO_IN_KLAMMERN)];
    for (const [, roh] of geklammert) gefunden(roh, zeile);
    if (geklammert.length && repo === null) { repo = geklammert.at(-1)[1]; repoEinzug = einzug; }
    if (s && !/^\s*-/.test(text) && einzug <= repoEinzug && !folgezeile) repo = null; // ein Feld der ganzen Datei, z. B. „ci:“
    // `entry` überschreibt auch bei fremden Hooks den Befehl. Eine Zeile wie „hooks:“ sagt allein nichts.
    if (NUR_SCHLUESSEL.test(inhalt)) continue;
    if (ENTRY.test(text) || UNKLAR.test(inhalt) || feld?.name === 'entry' || (repo === 'local' && !OHNE_BEFEHL.has(feld?.name))) out.push({ id: `hook ${inhalt}`, was: `Hook command: ${inhalt}`, zeile });
  }
  return out;
}

function pruefePreCommit(datei, added) {
  const neu = neueEintraege(seiten(datei, added, YAML_UMBRUCH), preCommitEintraege);
  if (!neu.length) return [];
  return [melde({ regel: 'autostart/git-hooks', datei: datei.filename, zeile: neu[0].zeile, text: neu[0].was, quelle: Q.hooks,
    warum: 'pre-commit gets a new source of hooks, or a hook with its own command. Hooks run by themselves at the next commit, once "pre-commit install" was called. Check the source and the command.',
    details: neu.map((e) => e.was) })];
}

const pruefeHooks = (datei, added) => (PRE_COMMIT.test(datei.filename) ? pruefePreCommit : LEFTHOOK.test(datei.filename) ? pruefeLefthook : pruefeHookDatei)(datei, added);

// ---------- autostart/build-wrapper (nur Änderungen) ----------

const WRAPPER_JAR = /(?:^|\/)(?:gradle|maven)-wrapper\.jar$/i;
const WRAPPER = /(?:^|\/)(?:gradle\/wrapper\/gradle-wrapper|\.mvn\/wrapper\/maven-wrapper)\.properties$/i;
const ADRESSEN = ['distributionUrl', 'wrapperUrl'];
const SUMMEN = ['distributionSha256Sum', 'wrapperSha256Sum'];
const GRADLE_SERVER = new Set(['services.gradle.org', 'downloads.gradle.org']);
const MAVEN_CENTRAL = new Set(['repo.maven.apache.org', 'repo1.maven.org']);
// Dort liegen Dateien vieler Besitzer unter einem Host: So viele Teile des Pfads gehören zur Herkunft.
const VIELE_BESITZER = new Map([['github.com', 2], ['raw.githubusercontent.com', 2], ['gitlab.com', 2], ['bitbucket.org', 2], ['s3.amazonaws.com', 1], ['storage.googleapis.com', 1]]);

const ohneMaske = (t) => t.replace(/\\(?:u([0-9a-f]{4})|([\s\S]))/gi, (m, h, z) => (h ? String.fromCharCode(parseInt(h, 16)) : z));

/**
 * Java-Properties: `\` am Ende setzt die Zeile fort, `#` und `!` sind Kommentare, der letzte gleiche Schlüssel gilt. Nur Leerzeichen, Tab und
 * Seitenvorschub trennen; ein anderes unsichtbares Zeichen gehört zum Schlüssel. `zeilenweise`: ohne Fortsetzung.
 */
function leseProperties(zeilen, zeilenweise = false) {
  const vorn = (t) => t.replace(/^[ \t\f]+/, '');
  const out = new Map();
  for (let i = 0; i < zeilen.length; i++) {
    const { zeile } = zeilen[i];
    let text = vorn(zeilen[i].text);
    if (!text || /^[#!]/.test(text)) continue;
    const teile = [];
    while (!zeilenweise && /\\*$/.exec(text.slice(-50))[0].length % 2 && i + 1 < zeilen.length) { teile.push(text.slice(0, -1)); text = vorn(zeilen[++i].text); }
    const m = /^([^\\=: \t\f]*(?:\\.[^\\=: \t\f]*)*)[ \t\f]*[=:]?[ \t\f]*(.*)$/s.exec(teile.join('') + text);
    if (m) out.set(ohneMaske(m[1]), { wert: ohneMaske(m[2]).trim(), zeile });
  }
  return out;
}

/** Woher ein Wrapper lädt, zum Vergleichen und Anzeigen. Nie mit Zugangsdaten oder vollem Pfad. */
function herkunft(wert) {
  let u = null;
  try { u = new URL(wert); } catch { /* relativer Pfad oder keine Adresse */ }
  if (!u || !/^https?:$/.test(u.protocol)) return { id: wert, name: 'something other than a web address', offiziell: false };
  const teile = u.pathname.split('/');
  // Maven Central: Gruppe und Name des Pakets, ohne Version und Datei. Dort kann jeder veröffentlichen.
  const pfad = MAVEN_CENTRAL.has(u.host) ? teile.slice(0, -2) : VIELE_BESITZER.has(u.hostname) ? teile.slice(0, VIELE_BESITZER.get(u.hostname) + 1) : [];
  const name = (u.protocol === 'http:' ? 'http://' : '') + u.host + pfad.join('/');
  const offiziell = u.protocol === 'https:' && (GRADLE_SERVER.has(u.host) || (MAVEN_CENTRAL.has(u.host) && u.pathname.startsWith('/maven2/org/apache/maven/')));
  return { id: name, name, offiziell };
}

function pruefeWrapper(datei, added) {
  const abschnitte = seiten(datei, added);
  const details = new Set(); let zeile = null;
  // Nicht jedes Startskript von Maven liest die Datei mit Java; zeilenweise gelesen kann eine andere Adresse gelten.
  for (const zeilenweise of /maven-wrapper/i.test(datei.filename) ? [false, true] : [false]) {
    const vor = leseProperties(abschnitte.flatMap((a) => a.vor), zeilenweise);
    const nach = leseProperties(abschnitte.flatMap((a) => a.nach), zeilenweise);
    for (const [i, k] of ADRESSEN.entries()) {
      const neu = nach.get(k); const alt = vor.get(k);
      const [summeNeu, summeAlt] = [nach, vor].map((m) => m.get(SUMMEN[i])?.wert);
      if (summeAlt && !summeNeu) details.add(`${SUMMEN[i]}: the checksum was removed`);
      if (summeAlt && summeNeu && summeAlt !== summeNeu && neu && neu.wert === alt?.wert) details.add(`${SUMMEN[i]}: another checksum for the same address`);
      if (!neu || neu.wert === alt?.wert) continue;
      const h = herkunft(neu.wert); const a = alt ? herkunft(alt.wert) : null;
      if (h.offiziell || (a && (a.id === h.id || a.id === `http://${h.id}`))) continue; // von http auf https ist eine Verbesserung
      zeile ??= neu.zeile;
      details.add(a ? `${k}: now from ${h.name}, before from ${a.name}` : `${k}: from ${h.name}`);
    }
  }
  if (!details.size) return [];
  return [melde({ regel: 'autostart/build-wrapper', datei: datei.filename, zeile, details: [...details], quelle: Q.wrapper,
    warum: 'The build wrapper downloads a build tool and runs it at the next build (gradlew, mvnw). This change moves the download to another place, or removes or replaces the checksum that protects it. Check the address and the checksum.' })];
}

const pruefeWrapperJar = (datei) => [melde({ regel: 'autostart/build-wrapper', datei: datei.filename, quelle: Q.wrapper,
  warum: 'New or changed wrapper jar. gradlew and mvnw run this program at every build, and a diff cannot show what is in it. Compare its SHA-256 with the one the project publishes, or create it again yourself.' })];

// ---------- autostart/native-build (nur Änderungen) ----------

const GYP = /(?:^|\/)binding\.gyp$/;
// In src/, tests/, examples/ und benches/ ist build.rs ein gewöhnliches Modul: Cargo sucht das Build-Skript neben Cargo.toml.
const istBuildRs = (p) => /(?:^|\/)build\.rs$/.test(p) && !/(?:^|\/)(?:src|tests|examples|benches)\//.test(p);

const pruefeNativ = (datei) => [melde({ regel: 'autostart/native-build', stufe: 'info', datei: datei.filename, quelle: Q.nativ,
  warum: GYP.test(datei.filename)
    ? 'New binding.gyp. npm then runs node-gyp at every install, also without an install script in package.json. Read which commands and sources it names.'
    : 'New build.rs. Cargo compiles and runs it before every build of this package, also when an editor only analyses the code. Read what it does.' })];

// ---------- Auswahl ----------

/** `name` passt auf den Pfad; `pruefe` urteilt über den Diff. `nurName`: Der Inhalt spielt keine Rolle. `nurNeu`: Änderungen an einer vorhandenen Datei zählen nicht. */
const ARTEN = [
  { regel: 'autostart/devcontainer', name: (p) => DEVCONTAINER.test(p), pruefe: pruefeDevcontainer, quelle: Q.dev },
  { regel: 'autostart/code-workspace', name: (p) => WORKSPACE.test(p), pruefe: pruefeWorkspace, quelle: Q.ws },
  { regel: 'autostart/direnv', name: (p) => /(?:^|\/)\.envrc$/i.test(p), pruefe: pruefeDirenv, quelle: Q.direnv },
  { regel: 'autostart/git-hooks', nurAenderung: true, name: (p) => [HOOK_ORDNER, LEFTHOOK, PRE_COMMIT].some((r) => r.test(p)), pruefe: pruefeHooks, quelle: Q.hooks },
  { regel: 'autostart/build-wrapper', nurAenderung: true, nurName: true, name: (p) => WRAPPER_JAR.test(p), pruefe: pruefeWrapperJar, quelle: Q.wrapper },
  { regel: 'autostart/build-wrapper', nurAenderung: true, name: (p) => WRAPPER.test(p), pruefe: pruefeWrapper, quelle: Q.wrapper },
  { regel: 'autostart/native-build', nurAenderung: true, nurName: true, nurNeu: true, name: (p) => GYP.test(p) || istBuildRs(p), pruefe: pruefeNativ, quelle: Q.nativ },
];

/** `added`: alle neuen Zeilen; ohne Patch der ganze Inhalt, falls er geladen wurde. */
export function pruefeStartdateien(datei, added, kontext = {}) {
  const pfad = datei.filename;
  const art = ARTEN.find((a) => a.name(pfad));
  if (!art || datei.status === 'removed' || (art.nurAenderung && kontext.scan)) return [];
  const sage = (warum) => [melde({ regel: art.regel, datei: pfad, warum, quelle: art.quelle })];
  // Der alte Ort kann wirkungslos gewesen sein (eine Vorlage, ein Beispiel), auch bei gleichem Namen.
  const neuerOrt = datei.status === 'renamed' || datei.status === 'copied';
  if (art.nurNeu && datei.status !== 'added' && !neuerOrt) return [];
  if (art.nurName) return art.pruefe(datei, added);
  if (neuerOrt) return sage('A file was moved, renamed or copied to this place. A tool can run what it contains from here, and the diff does not show all of it. Read the whole file.');
  if (!datei.patch && !added.length) return sage('This file can start commands, but there is no diff to check (binary, too large, or only the file mode changed). Read it by hand.');
  return art.pruefe(datei, added);
}

/** Symlinks mit so einem Namen (nur im lokalen Modus bekannt): Das Werkzeug liest das Ziel, hier wird es nicht verfolgt. */
export function pruefeStartlinks(ungelesen = [], kontext = {}) {
  return ungelesen.flatMap(({ filename }) => {
    const art = ARTEN.find((a) => a.name(filename));
    if (!art || (art.nurAenderung && kontext.scan)) return [];
    return [melde({ regel: art.regel, stufe: art.regel === 'autostart/native-build' ? 'info' : 'warn', datei: filename, quelle: art.quelle,
      warum: 'This is a symlink. The tool that uses this name reads the target, which is not followed here. Check where it points and what the target runs.' })];
  });
}
