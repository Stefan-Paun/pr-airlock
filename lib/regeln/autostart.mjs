// Dinge, die von selbst laufen, sobald jemand den Ordner öffnet oder `npm install` tippt.
import { befund } from '../befund.mjs';
import { dateiname, neuerStand } from '../diff.mjs';
import { leseJsonc, istObjekt } from './jsonc.mjs';

const Q = { tj: 'TasksJacker/PolinRider: .vscode/tasks.json with runOn: folderOpen (OSM dossier)', npm: 'Common supply-chain vector: lifecycle scripts' };
// Download, der ohne Umweg in einer Shell landet: „… | sudo /bin/bash“, sh -c "$(…)", bash <(…), eval "$(…)", source <(…). Die Zähler sind begrenzt, damit präparierte Zeilen nicht bremsen.
const LADEN = String.raw`\b(?:curl|wget|iwr|Invoke-WebRequest|Invoke-RestMethod)\b`;
const ORDNER = String.raw`(?:[\w.~/-]{0,100}\/)?`;
const SHELL = String.raw`(?:ba|z|da)?sh\b(?![/-])`;
const VORSATZ = String.raw`(?:${ORDNER}(?:sudo|doas|env|exec|command|nohup)\s{1,20}|\w{1,40}=\S{0,100}\s{1,20}|-[ugCDhpRrTU]\s{1,20}[\w.-]{1,40}\s{1,20}|-\S{1,40}\s{1,20}){0,6}`; // sudo -u root, env X=1
const PIPE_SHELL = new RegExp([
  String.raw`${LADEN}[^\n|]{0,300}\|&?\s*${VORSATZ}${ORDNER}${SHELL}`,
  String.raw`\b${SHELL}\s{1,20}(?:-[\w-]{1,30}\s{1,20}){1,4}(?:\\?["'])?\s{0,20}(?:\$\(|${'`'})\s{0,20}(?:sudo\s{1,20})?${LADEN}`,
  String.raw`\b${SHELL}\s{1,20}(?:-[\w-]{1,30}\s{1,20}){0,4}(?:<\s{1,20})?<\(\s{0,20}(?:sudo\s{1,20})?${LADEN}`,
  String.raw`\beval\s{1,20}(?:\\?["'])?\s{0,20}(?:\$\(|${'`'})\s{0,20}(?:sudo\s{1,20})?${LADEN}`,
  String.raw`(?:\bsource|(?:^|[\s;&|("'])\.)\s{1,20}<\(\s{0,20}(?:sudo\s{1,20})?${LADEN}`,
  String.raw`\|\s*iex\b|\bInvoke-Expression\b|\bpowershell\b[^\n]{0,80}-enc(?:odedcommand)?\b`,
].join('|'), 'i');

// Skripte, die npm bei einer Installation von selbst startet. Das Kommando darf beliebig lang sein und \" enthalten.
const INSTALL_SKRIPT = /"(?:pre|post)?(?:install|prepare|prepublish|prepack)"\s*:\s*"([^"\\\n]*(?:\\.[^"\\\n]*)*)/g;
// JSON.parse löst \u0070 zu p auf. Anführungszeichen und Backslash bleiben maskiert, sonst endet das Kommando zu früh.
const ohneEscapes = (t) => t.replace(/\\u00([2-7][0-9a-f])/gi, (e, h) => (/^(?:22|5c)$/i.test(h) ? e : String.fromCharCode(parseInt(h, 16))));

/** Install-Skripte, an denen etwas neu ist: der Name, das Kommando oder beides. Beide dürfen in verschiedenen Zeilen stehen. */
function neueInstallSkripte(datei, added) {
  const out = [];
  const abschnitte = datei.patch ? neuerStand(datei.patch) : [added.map((a) => ({ ...a, neu: true }))];
  for (const zeilen of abschnitte) {
    const text = zeilen.map((z) => ohneEscapes(z.text)).join('\n');
    let nr = 0; let umbruch = text.indexOf('\n'); // aktuelle Zeile und ihr Ende
    const zeileBei = (stelle) => { while (umbruch >= 0 && umbruch < stelle) { nr++; umbruch = text.indexOf('\n', umbruch + 1); } return nr; };
    for (const m of text.matchAll(INSTALL_SKRIPT)) {
      const von = zeileBei(m.index);
      const ende = zeileBei(m.index + m[0].length);
      if (zeilen.slice(von, ende + 1).some((z) => z.neu)) out.push({ kommando: m[1], zeile: zeilen[ende].zeile, text: zeilen[ende].text });
    }
  }
  return out;
}

// Der eine harmlose Watcher, den Projekte wirklich beim Öffnen starten. Bewusst eng: ein einzelnes tsc mit diesen Schaltern.
// „yarn tsc“ und „pnpm tsc“ ohne exec gehören nicht dazu: Sie starten zuerst ein gleichnamiges Skript aus package.json, auch eines, das schon im Repo steht.
const TSC_WATCH = /^(?:npx (?:--no-install )?|(?:pnpm|yarn) exec )?tsc(?=.* (?:--watch|-w)(?: |$))(?: (?:--watch|-w|--noEmit|--build|-b|--preserveWatchOutput|--pretty|(?:-p|--project) [\w./-]+))+$/;
// Felder, die am Kommando nichts ändern. Alles andere (args, options.env/cwd/shell, windows/osx/linux, dependsOn …) kann ein anderes Programm starten.
const TASK_FELDER = new Set(['version', 'tasks', 'label', 'detail', 'type', 'command', 'problemMatcher', 'isBackground', 'runOptions', 'runOn', 'instanceLimit',
  'group', 'kind', 'isDefault', 'presentation', 'reveal', 'revealProblems', 'panel', 'echo', 'focus', 'clear', 'close', 'showReuseMessage']);

/**
 * Bestehen die hinzugefügten Zeilen einer tasks.json nur aus tsc-Watchern? Nur dann wird aus block ein warn.
 * Der Text muss vollständig aus einfachen JSON-Zeichen bestehen: Kommentare und Escapes (\\u0063ommand) könnten ein zweites Kommando verstecken.
 */
export function nurTscWatch(text) {
  const token = [];
  const rest = text.replace(/"([^"\\\r\n]*)"|[{}[\],:]|\b(?:true|false|\d+)\b/g, (t, s) => { token.push(s === undefined ? { t } : { s }); return ''; });
  if (rest.trim()) return false;
  let kommandos = 0;
  for (let i = 0; i < token.length; i++) {
    if (token[i].s === undefined || token[i + 1]?.t !== ':') continue;
    if (!TASK_FELDER.has(token[i].s)) return false;
    const wert = token[i + 2]?.s;
    if (token[i].s === 'type' && !['shell', 'process'].includes(wert)) return false;
    if (token[i].s !== 'command') continue;
    if (!TSC_WATCH.test(wert ?? '')) return false;
    kommandos++;
  }
  return kommandos > 0;
}

// Dateien, die mitbestimmen, welches Programm hinter „tsc“ startet. Bewusst nur am Namen festgemacht: Im Inhalt ließe sich "tsc" per JSON-Escape verstecken.
const TSC_UMGEBUNG = [
  /(?:^|\/)tsc(?:\.\w+)?$/iu, // eigenes tsc
  /(?:^|\/)(?:npx|npm|pnpm|yarn|node)\.(?:cmd|bat|exe|com|ps1)$/iu, // cmd.exe sucht zuerst im aktuellen Ordner
  /(?:^|\/)(?:node_modules|\.yarn)(?:\/|$)/iu, // auch als Symlink statt als Ordner
  /(?:^|\/)package\.(?:json|json5|yaml)$/iu, // bin, scripts, dependencies
  /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml)$/iu, // woher typescript kommt
  /(?:^|\/)(?:\.npmrc|\.yarnrc(?:\.yml)?|\.pnpmfile\.[cm]?js|pnpmfile\.js|pnpm-workspace\.ya?ml|\.pnp(?:\.loader)?\.[cm]?js)$/iu,
  /(?:^|\/)\.vscode\/settings\.json$/iu, // Terminal-Profil und PATH
];

/** Fasst der PR etwas an, das die Auflösung von „tsc“ ändern kann? Dann ist der Watcher nicht mehr sicher der TypeScript-Compiler. */
export const aendertTscAufloesung = (dateien) => dateien.some((d) => d.status !== 'removed' && TSC_UMGEBUNG.some((r) => r.test(d.filename)));

export const istTasksDatei = (pfad) => /(?:^|\/)\.vscode\/tasks\.json$/i.test(pfad);

// VS Code vergleicht den Wert ohne Groß-/Kleinschreibung. Gesucht wird im neu geschriebenen JSON, also ohne Escapes und Kommentare.
const LAEUFT_VON_SELBST = /"runOn":"folderopen"/i;

/**
 * Alle Tasks einer ganzen tasks.json, die beim Öffnen des Ordners starten, samt allem, was ihren Start mitbestimmt.
 * null = keine. `kern` ist gleich, solange sich daran nichts ändert; Anzeige-Felder zählen nicht.
 */
export function autostartTasks(text) {
  const doc = leseJsonc(text);
  if (!istObjekt(doc)) {
    // VS Code liest auch leicht kaputtes JSON. Dann entscheidet der Rohtext.
    const roh = String(text).replace(/\\u([0-9a-f]{4})/gi, (t, h) => String.fromCharCode(parseInt(h, 16))).replace(/\s+/g, ' ');
    return /"folderopen"/i.test(roh) ? { kern: roh, watcher: false } : null;
  }
  const { version, tasks, inputs, ...global } = doc;
  const alle = Array.isArray(tasks) ? tasks : [];
  const fuerAlle = LAEUFT_VON_SELBST.test(JSON.stringify(global));
  let auto = fuerAlle ? alle : alle.filter((t) => LAEUFT_VON_SELBST.test(JSON.stringify(t)));
  if (!auto.length && !fuerAlle) return null;
  if (auto.some((t) => t?.dependsOn)) auto = alle; // zieht andere Tasks mit; welche genau, wird nicht geraten
  const ohneAnzeige = auto.map((t) => { if (!istObjekt(t)) return t; const { presentation, problemMatcher, detail, group, ...rest } = t; return rest; });
  const kern = JSON.stringify({ tasks: ohneAnzeige, ...global });
  return { kern: kern.includes('${input:') ? kern + JSON.stringify(inputs ?? null) : kern, watcher: nurTscWatch(JSON.stringify({ tasks: auto, ...global })) };
}

/** tasks.json als Symlink: Was VS Code dann liest, steht woanders und wird hier nicht verfolgt. */
export const tasksSymlink = (pfad, ziel = '') => befund({ regel: 'autostart/vscode-task', stufe: 'warn', datei: pfad, text: ziel,
  warum: 'This tasks.json is a symlink, or looks like one (GitHub shows only the path it points to). VS Code reads the target. Check whether a task there runs when the folder is opened.', quelle: Q.tj });

function pruefeTasksGanz(pfad, { kopf, vorher }, tscUnsicher) {
  // Die API nennt keinen Dateimodus. Der Inhalt eines Symlinks ist nur ein Pfad: eine Zeile, keine Klammer, kein Kommentar.
  if (/^\s*(?!\/[/*])[^\s{}[\]][^\n{}[\]]*$/.test(kopf) && kopf !== vorher) return [tasksSymlink(pfad, kopf)];
  const jetzt = autostartTasks(kopf);
  if (!jetzt || (vorher != null && autostartTasks(vorher)?.kern === jetzt.kern)) return [];
  const kommando = /"command"\s*:|"type"\s*:\s*"(?:shell|process)"/i.test(jetzt.kern);
  const watcher = jetzt.watcher && !tscUnsicher;
  return [befund({ regel: 'autostart/vscode-task', stufe: kommando && !watcher ? 'block' : 'warn', datei: pfad, text: jetzt.kern.match(/"command"\s*:\s*"[^"]{0,200}"/)?.[0] || '',
    warum: watcher ? 'A VS Code task starts a TypeScript watcher (tsc --watch) when the folder is opened. Common, but it starts without asking once automatic tasks are allowed.'
      : kommando ? 'Read in the whole file: after this PR a VS Code task runs a new or changed command when the folder is opened. This is how TasksJacker spreads.'
        : 'Read in the whole file: the PR adds or changes a VS Code task with runOn: folderOpen. Check what it starts.', quelle: Q.tj })];
}

/** `ganz`: { kopf, vorher } für Dateien, die ganz gelesen wurden (siehe ganz.mjs), sonst null. */
export function pruefeAutostart(datei, added, { tscUnsicher = false, ganz = null } = {}) {
  const out = [];
  const pfad = datei.filename;
  const name = dateiname(pfad);
  const text = added.map((a) => a.text).join('\n');

  if (istTasksDatei(pfad)) {
    if (ganz) out.push(...pruefeTasksGanz(pfad, ganz, tscUnsicher));
    // Ohne den ganzen Inhalt bleibt nur die Wortprobe auf den neuen Zeilen. Mit ihm entscheidet der Vergleich, sonst zählt schon ein Einrücken als neu.
    const folderOpen = !ganz && /"runOn"\s*:\s*"folderOpen"/i.test(text);
    const shell = /"type"\s*:\s*"(?:shell|process)"/i.test(text) || /"command"\s*:/.test(text);
    const watcher = folderOpen && shell && nurTscWatch(text);
    if (watcher && !tscUnsicher) {
      out.push(befund({ regel: 'autostart/vscode-task', stufe: 'warn', datei: pfad, text: text.match(/"command"\s*:\s*"[^"]{0,200}"/)?.[0] || '',
        warum: 'A VS Code task starts a TypeScript watcher (tsc --watch) when the folder is opened. Common, but it starts without asking once automatic tasks are allowed.', quelle: Q.tj }));
    } else if (folderOpen && shell) {
      out.push(befund({ regel: 'autostart/vscode-task', stufe: 'block', datei: pfad, text: text.match(/"command"\s*:\s*"[^"]{0,200}"/)?.[0] || '',
        warum: watcher
          ? 'A VS Code task starts "tsc" when the folder is opened, and the same PR changes a file that can decide which program that is (e.g. package.json, .npmrc, node_modules).'
          : 'A VS Code task runs a command when the folder is opened. This is how TasksJacker spreads.', quelle: Q.tj }));
    } else if (folderOpen) {
      out.push(befund({ regel: 'autostart/vscode-task', stufe: 'warn', datei: pfad, warum: 'VS Code task with runOn: folderOpen added. Check the command.', quelle: Q.tj }));
    }
  }
  if (/(?:^|\/)\.vscode\/settings\.json$/i.test(pfad) && /task\.allowAutomaticTasks"\s*:\s*"on"/.test(text)) {
    out.push(befund({ regel: 'autostart/vscode-settings', stufe: 'warn', datei: pfad, warum: 'A workspace setting turns on automatic tasks.', quelle: Q.tj }));
  }
  if (/(?:^|\/)\.idea\/.*\.xml$/i.test(pfad) && /<option name="RUN_ON_STARTUP"|StartupTask|BeforeLaunch/i.test(text)) {
    out.push(befund({ regel: 'autostart/idea', stufe: 'warn', datei: pfad, warum: 'JetBrains startup configuration changed.', quelle: Q.tj }));
  }
  if (name === 'package.json') {
    // Ein Befund je Datei, der strengste: Je Skript einer hieße bei einer präparierten Riesenzeile, sie hunderttausendfach zu kürzen.
    const skripte = neueInstallSkripte(datei, added);
    const schlimm = skripte.find(({ kommando }) => PIPE_SHELL.test(kommando) || /\bnode\s+-e\b|\beval\b|\bbase64\b/.test(kommando));
    const skript = schlimm || skripte[0];
    if (skript) {
      out.push(befund({ regel: 'autostart/npm-lifecycle', stufe: schlimm ? 'block' : 'warn', datei: pfad, zeile: skript.zeile, text: skript.text,
        warum: 'New or changed npm lifecycle script; it runs automatically on every install.', quelle: Q.npm }));
    }
  }
  for (const { zeile, text: t } of added) {
    if (!/curl|wget|iwr|iex|invoke-|powershell/i.test(t)) continue; // billige Vorprüfung
    if (PIPE_SHELL.test(t)) {
      out.push(befund({ regel: 'autostart/pipe-to-shell', stufe: /\.(?:md|mdx|txt|rst)$/i.test(pfad) ? 'info' : 'warn', datei: pfad, zeile, text: t,
        warum: 'A download goes straight into a shell. Fine in documentation, check it in scripts and workflows.', quelle: Q.npm }));
      break;
    }
  }
  return out;
}
