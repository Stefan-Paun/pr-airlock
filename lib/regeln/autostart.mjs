// Dinge, die von selbst laufen, sobald jemand den Ordner öffnet oder `npm install` tippt.
import { befund } from '../befund.mjs';
import { dateiname } from '../diff.mjs';

const Q = { tj: 'TasksJacker/PolinRider: .vscode/tasks.json mit runOn: folderOpen (OSM-Dossier)', npm: 'Gängiger Supply-Chain-Vektor: Lifecycle-Skripte' };
const PIPE_SHELL = /\b(?:curl|wget|iwr|Invoke-WebRequest|Invoke-RestMethod)\b[^\n|]{0,300}\|\s*(?:ba|z|da)?sh\b|\|\s*iex\b|\bInvoke-Expression\b|\bpowershell\b[^\n]{0,80}-enc(?:odedcommand)?\b/i;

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

export function pruefeAutostart(datei, added, { tscUnsicher = false } = {}) {
  const out = [];
  const pfad = datei.filename;
  const name = dateiname(pfad);
  const text = added.map((a) => a.text).join('\n');

  if (/(?:^|\/)\.vscode\/tasks\.json$/i.test(pfad)) {
    const folderOpen = /"runOn"\s*:\s*"folderOpen"/i.test(text);
    const shell = /"type"\s*:\s*"(?:shell|process)"/i.test(text) || /"command"\s*:/.test(text);
    const watcher = folderOpen && shell && nurTscWatch(text);
    if (watcher && !tscUnsicher) {
      out.push(befund({ regel: 'autostart/vscode-task', stufe: 'warn', datei: pfad, text: text.match(/"command"\s*:\s*"[^"]{0,200}"/)?.[0] || '',
        warum: 'VS-Code-Task startet beim Öffnen des Ordners einen TypeScript-Watcher (tsc --watch). Üblich, läuft aber ohne Nachfrage los, sobald automatische Tasks erlaubt sind.', quelle: Q.tj }));
    } else if (folderOpen && shell) {
      out.push(befund({ regel: 'autostart/vscode-task', stufe: 'block', datei: pfad, text: text.match(/"command"\s*:\s*"[^"]{0,200}"/)?.[0] || '',
        warum: watcher
          ? 'VS-Code-Task startet beim Öffnen des Ordners „tsc“, und derselbe PR ändert eine Datei, die bestimmen kann, welches Programm dahintersteht (z. B. package.json, .npmrc, node_modules).'
          : 'VS-Code-Task startet beim Öffnen des Ordners ein Kommando. Genau so verbreitet sich TasksJacker.', quelle: Q.tj }));
    } else if (folderOpen) {
      out.push(befund({ regel: 'autostart/vscode-task', stufe: 'warn', datei: pfad, warum: 'VS-Code-Task mit runOn: folderOpen hinzugefügt. Bitte Kommando prüfen.', quelle: Q.tj }));
    }
  }
  if (/(?:^|\/)\.vscode\/settings\.json$/i.test(pfad) && /task\.allowAutomaticTasks"\s*:\s*"on"/.test(text)) {
    out.push(befund({ regel: 'autostart/vscode-settings', stufe: 'warn', datei: pfad, warum: 'Automatische Tasks werden per Workspace-Einstellung freigeschaltet.', quelle: Q.tj }));
  }
  if (/(?:^|\/)\.idea\/.*\.xml$/i.test(pfad) && /<option name="RUN_ON_STARTUP"|StartupTask|BeforeLaunch/i.test(text)) {
    out.push(befund({ regel: 'autostart/idea', stufe: 'warn', datei: pfad, warum: 'JetBrains-Startkonfiguration geändert.', quelle: Q.tj }));
  }
  if (name === 'package.json') {
    for (const { zeile, text: t } of added) {
      const m = /"(pre|post)?(?:install|prepare|prepublish|prepack)"\s*:\s*"([^"]{0,300})"/.exec(t);
      if (m) {
        out.push(befund({ regel: 'autostart/npm-lifecycle', stufe: PIPE_SHELL.test(m[2]) || /\bnode\s+-e\b|\beval\b|\bbase64\b/.test(m[2]) ? 'block' : 'warn', datei: pfad, zeile, text: t,
          warum: 'Neues oder geändertes npm-Lifecycle-Skript läuft bei jedem Install automatisch.', quelle: Q.npm }));
      }
    }
  }
  for (const { zeile, text: t } of added) {
    if (!t.includes('|') && !t.includes('Invoke-Expression') && !t.includes('owershell') && !t.includes('owerShell')) continue;
    if (PIPE_SHELL.test(t)) {
      out.push(befund({ regel: 'autostart/pipe-to-shell', stufe: /\.(?:md|mdx|txt|rst)$/i.test(pfad) ? 'info' : 'warn', datei: pfad, zeile, text: t,
        warum: 'Download wird direkt in eine Shell gepiped. In Doku ok, in Skripten und Workflows prüfen.', quelle: Q.npm }));
      break;
    }
  }
  return out;
}
