// Weitere Dateien, die Befehle von selbst oder nach einem Klick starten: Dev-Container und VS-Code-Workspaces.
// Reine Funktionen über Name, Status und Diff. Verglichen wird, was der Diff vom Stand davor und danach zeigt: Was auf beiden Seiten steht,
// ist nicht neu, auch wenn es eingerückt oder verschoben wurde. JSON mit Kommentaren wird in Token zerlegt, nicht mit JSON.parse gelesen:
// Ein Diff zeigt nur Ausschnitte.
import { befund } from '../befund.mjs';
import { dateiname } from '../diff.mjs';

const Q = {
  dev: 'Dev container specification: lifecycle scripts',
  ws: 'VS Code documentation: tasks with runOn folderOpen, multi-root workspaces',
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

// ---------- Auswahl ----------

/** `name` passt auf den Pfad; `pruefe` urteilt über den Diff. */
const ARTEN = [
  { regel: 'autostart/devcontainer', name: (p) => DEVCONTAINER.test(p), pruefe: pruefeDevcontainer, quelle: Q.dev },
  { regel: 'autostart/code-workspace', name: (p) => WORKSPACE.test(p), pruefe: pruefeWorkspace, quelle: Q.ws },
];

/** `added`: alle neuen Zeilen; ohne Patch der ganze Inhalt, falls er geladen wurde. */
export function pruefeStartdateien(datei, added, kontext = {}) {
  const pfad = datei.filename;
  const art = ARTEN.find((a) => a.name(pfad));
  if (!art || datei.status === 'removed' || (art.nurAenderung && kontext.scan)) return [];
  const melde = (warum) => [befund({ regel: art.regel, stufe: art.stufe ?? 'warn', datei: pfad, warum, quelle: art.quelle })];
  const vorher = datei.status === 'renamed' || datei.status === 'copied' ? datei.previous_filename ?? '' : null;
  if (vorher !== null && !(art.name(vorher) && dateiname(vorher) === dateiname(pfad))) {
    return melde('A file was renamed or copied to this name. From now on a tool runs what it contains, and the diff does not show all of it. Read the whole file.');
  }
  if (!datei.patch && !added.length) {
    if (vorher !== null && !(datei.changes || datei.additions || datei.deletions)) return []; // nur verschoben
    return melde('This file can start commands, but there is no diff to check (binary, too large, or only the file mode changed). Read it by hand.');
  }
  return art.pruefe(datei, added);
}
