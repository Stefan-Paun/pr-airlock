// Projekt-Hygiene: Workflow-Änderungen aus Forks, versteckte Skripte, .gitignore-Tricks.
import { befund } from '../befund.mjs';
import { dateiname } from '../diff.mjs';

const Q = 'OSM dossier (config.bat in .gitignore) and GitHub Actions security guide';

export const istWorkflow = (pfad) => /^\.github\/workflows\//.test(pfad);
export const istAktiverWorkflow = (pfad) => /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(pfad);

// Ausdrücke, die sicher auf den Code des PRs zeigen. Alles andere in ref: und repository: gilt als unklar, außer es steht in HARMLOSER_WERT.
const PR_KOPF = /pull_request\s*\.\s*(?:head\b|merge_commit_sha)|refs\/pull\//i;
const HARMLOSER_WERT = /^(?:true|false|null|secrets\.[\w-]+|github\.(?:base_ref|sha|ref|ref_name|repository|repository_owner|event_name|workflow_sha|event\.(?:action|number|pull_request\.number|pull_request\.base(?:\.[\w-]+)*|repository(?:\.[\w-]+)*|release\.tag_name)))$/i;

// Holt den PR sicher erkennbar. Globale Optionen (git -C, gh -R) sind vorher entfernt, siehe befehle().
const PR_PER_SHELL = /\bgh\s+pr\s+checkout\b|\bgit\s+(?:fetch|pull|checkout|switch)\b[^\n]{0,300}(?:\bpull\/|pull_request\.head\b)|\b(?:git|gh\s+repo)\s+clone\b[^\n]{0,300}(?:pull_request\.head\b|github\.head_ref\b)/gi;

// Eine Variable, deren Wert nicht sicher zur Basis gehört. Vor @ steht ein Token (https://x:$TOKEN@github.com).
const VARIABLE = String.raw`\$(?!\{?(?:GITHUB_(?:BASE_REF|WORKSPACE|REPOSITORY|SERVER_URL|SHA)|RUNNER_TEMP)\b|\{\{\s*(?:github\.(?:base_ref|workspace|repository|server_url|sha|event\.pull_request\.base(?:\.\w+)*)|runner\.temp)\s*\}\}|(?:\{\{[^}\n]{0,200}\}\}|\{?\w+\}?)@[\w$])`;
// Holt vielleicht den PR: git oder ein Archiv-Abruf mit so einer Variablen. Nur auffällig, wenn die Datei den PR-Head überhaupt erwähnt.
const HOLT_VARIABLE = new RegExp(String.raw`(?:\bgit\s+(?:fetch|pull|checkout|switch|reset|merge|clone|worktree\s+add|remote\s+(?:add|set-url))\b|\bgh\s+repo\s+clone\b|\b(?:tarball|zipball|archive|codeload\.github\.com)\/)[^\n]{0,300}?${VARIABLE}|\bdownload(?:Tar|Zip)ballArchive\b`, 'gi');
const NENNT_KOPF = /pull_request\s*\.\s*head\b|github\s*\.\s*head_ref|\bhead\.(?:sha|ref)\b/i;

/** Zeilen ohne Kommentare und Leerzeilen. `#` in Anführungszeichen bleibt stehen. */
const ohneKommentare = (text) => String(text).split(/\r\n?|\n/)
  .map((z) => z.replace(/("(?:[^"\\]|\\.)*(?:"|\\?$)|'[^']*(?:'|$))|(?:^|\s)#.*$/g, (t, s) => s ?? '')).filter((z) => z.trim());
const einzug = (z) => /^ */.exec(z)[0].length;

/** Die Schritte aller `steps:`-Listen, je als Zeilenblock, und die Zeilen außerhalb davon. Bewusst einfach: nur Einrückung, kein YAML-Parser. */
function schritte(zeilen) {
  const out = []; const rest = [];
  let liste = null; // { einzug, strich, block }
  for (const z of zeilen) {
    const e = einzug(z);
    if (liste) {
      const punkt = /^ *-(?: |$)/.test(z);
      if (liste.strich === null && punkt && e >= liste.einzug) liste.strich = e;
      if (e > liste.einzug || (punkt && e === liste.strich)) {
        if (punkt && e === liste.strich) out.push(liste.block = []);
        if (!liste.block) out.push(liste.block = []); // steps: in Klammer-Schreibweise über mehrere Zeilen
        liste.block.push(z);
        continue;
      }
      liste = null;
    }
    const m = /^( *)(?:- )?['"]?steps['"]?\s*:\s*(.*)$/.exec(z);
    if (m) { liste = { einzug: e, strich: null, block: null }; if (m[2]) out.push(liste.block = [z]); }
    else if (/[{,]\s*['"]?steps['"]?\s*:/.test(z)) out.push([z]); // ganzer Job in einer Zeile
    else rest.push(z);
  }
  return { bloecke: out, rest };
}

/** Werte von ref: und repository: eines Schritts, samt Fortsetzungszeilen. */
function zielWerte(block) {
  const werte = [];
  block.forEach((z, i) => {
    const m = /(?:^|[\s{,-])['"]?(?:ref|repository)['"]?\s*:(.*)$/.exec(z);
    if (!m) return;
    let wert = m[1];
    for (let j = i + 1; j < block.length && einzug(block[j]) > einzug(z); j++) wert += ' ' + block[j].trim();
    werte.push(wert.replace(/\[\s*['"]([\w-]+)['"]\s*\]/g, '.$1').replace(/\s+/g, ' ').trim());
  });
  return werte;
}

/** Enthält der Wert nur Text und Ausdrücke, die sicher nicht auf den PR-Head zeigen? */
function harmlos(wert) {
  return wert.split('${{').slice(1).every((teil) => {
    const ende = teil.indexOf('}}');
    if (ende < 0) return false;
    const ausdruck = teil.slice(0, ende).replace(/'[^']*'/g, ' ');
    return !ausdruck.includes('[') && (ausdruck.match(/[a-z_][\w-]*(?:\s*\.\s*[\w*-]+)*/gi) || []).every((n) => HARMLOSER_WERT.test(n.replace(/\s/g, '')));
  });
}

const WERT = String.raw`(?:\$\{\{[^}\n]{0,300}\}\}|"[^"\n]{0,300}"|'[^'\n]{0,300}'|[^\s"'])+`;
const GIT_OPTIONEN = new RegExp(String.raw`\bgit(?:[ \t]+(?:(?:-[Cc]|--(?:git-dir|work-tree|namespace|config-env))[ \t]+${WERT}|-${WERT}))+`, 'g');
const GH_OPTIONEN = new RegExp(String.raw`\b(gh(?:[ \t]+pr)?)(?:[ \t]+(?:(?:-R|--repo)[ \t]+${WERT}|(?:-R|--repo=)${WERT}))+`, 'g');

/** Text eines Schritts mit jedem Befehl in einer Zeile und ohne Optionen vor dem Unterbefehl: „git -C x fetch“ wird „git fetch“. */
function befehle(block) {
  let text = ''; let tiefe = -1; // tiefe: Spalte von run:, solange dessen Fortsetzung ohne | läuft
  for (const z of block) {
    const weiter = tiefe >= 0 && einzug(z) > tiefe;
    text += (weiter ? ' ' : '\n') + (weiter ? z.trim() : z);
    if (weiter) continue;
    const m = /^([ -]*)['"]?run['"]?\s*:\s*(?!\s|\|)/.exec(z);
    tiefe = m ? m[1].length : -1;
  }
  return text.replace(/\\\n\s*/g, ' ').replace(GIT_OPTIONEN, 'git').replace(GH_OPTIONEN, '$1');
}

/** Holt ein Workflow mit pull_request_target den Code des PRs? { sicher: [...], unklar: [...] }, leer ohne diesen Trigger. */
export function pwnStellen(text) {
  const zeilen = ohneKommentare(text);
  const sicher = []; const unklar = [];
  // „event_name == 'pull_request_target'“ ist eine Abfrage, kein Trigger.
  const trigger = zeilen.some((z) => /pull_request_target/.test(z.replace(/event_name\s*[!=]=\s*['"]pull_request_target['"]/g, '')));
  if (trigger) {
    const { bloecke, rest } = schritte(zeilen);
    const nenntKopf = NENNT_KOPF.test(text);
    // Eine andere Action oder ein wiederverwendeter Workflow bekommt den PR-Head als ref: und holt ihn wahrscheinlich.
    const fremdesZiel = (block) => {
      if (block.some((z) => /\buses['"]?\s*:/.test(z))) unklar.push(...zielWerte(block).filter((w) => w.includes('${{') && (PR_KOPF.test(w) || (/pull_request|head_ref/.test(w) && !harmlos(w)))));
    };
    fremdesZiel(rest);
    for (const block of bloecke) {
      if (block.some((z) => /actions\/checkout/i.test(z))) {
        for (const w of zielWerte(block)) { if (PR_KOPF.test(w)) sicher.push(w); else if (!harmlos(w)) unklar.push(w); }
      } else fremdesZiel(block);
      const b = befehle(block);
      for (const muster of nenntKopf ? [PR_PER_SHELL, HOLT_VARIABLE] : [PR_PER_SHELL]) unklar.push(...(b.match(muster) || []));
    }
  }
  return { sicher, unklar };
}

/** Was im Kopf-Stand steht und vorher nicht (gleiche Stellen werden gezählt, nicht nur verglichen). */
function neueStellen({ kopf, vorher }) {
  const jetzt = pwnStellen(kopf);
  const alt = vorher == null ? { sicher: [], unklar: [] } : pwnStellen(vorher);
  const minus = (a, b) => { const rest = [...b]; return a.filter((x) => { const i = rest.indexOf(x); if (i < 0) return true; rest.splice(i, 1); return false; }); };
  return { sicher: minus(jetzt.sicher, alt.sicher), unklar: minus(jetzt.unklar, alt.unklar) };
}

// Aliase, Merge-Schlüssel, Escapes und „? schlüssel“ löst der einfache Leser nicht auf.
const YAML_SCHWER = /(?:[:\-,[{]|^)\s*\*[\w-]+\s*(?:[,}\]]|$)|<<\s*:|\\[ux][0-9a-f]{2}|^\s*(?:- )?\?\s/im;

/** Kann der Leser alles sehen, was für einen Checkout zählt? Sonst darf „nichts gefunden“ nicht entwarnen. */
function leserReicht(kopf) {
  const zeilen = ohneKommentare(kopf);
  const zahl = (z) => (z.join('\n').match(/actions\/checkout/gi) || []).length;
  return !YAML_SCHWER.test(zeilen.join('\n')) && zahl(zeilen) === zahl(schritte(zeilen).bloecke.flat());
}

export function pruefeProjekt(datei, added, kontext = {}) {
  const out = [];
  const pfad = datei.filename;
  const name = dateiname(pfad);
  const text = added.map((a) => a.text).join('\n');

  if (istWorkflow(pfad)) {
    const code = ohneKommentare(text).join('\n');
    const neu = kontext.ganz ? neueStellen(kontext.ganz) : { sicher: [], unklar: [] };
    // Die Wortprobe sieht nur, dass alle Teile irgendwo in den neuen Zeilen stehen. Allein zählt sie nur, wenn der ganze Inhalt fehlt oder nicht sicher lesbar ist. Kommentare zählen nie.
    const worte = [/pull_request_target/, /actions\/checkout/, /head\.(?:sha|ref)|github\.event\.pull_request\.head/].every((r) => r.test(code));
    if (neu.sicher.length || (worte && (!kontext.ganz || neu.unklar.length || !leserReicht(kontext.ganz.kopf)))) {
      out.push(befund({ regel: 'project/workflow-pwn-request', stufe: 'block', datei: pfad, text: neu.sicher[0] || '', warum: 'pull_request_target plus a checkout of the PR head: outside code runs with the rights of the repository ("pwn request").', quelle: Q }));
    } else {
      if (neu.unklar.length) out.push(befund({ regel: 'project/workflow-pwn-request', stufe: 'warn', datei: pfad, text: neu.unklar[0], warum: 'pull_request_target, and a step may fetch the code of the PR (through a variable, head_ref or a shell command). Check where the value comes from.', quelle: Q }));
      if (kontext.ausFork && !kontext.scan) out.push(befund({ regel: 'project/workflow-from-fork', stufe: 'warn', datei: pfad, warum: 'A fork changes a workflow file. Check permissions, triggers and secrets.', quelle: Q }));
    }
  }
  if (name === '.gitignore') {
    for (const { zeile, text: t } of added) {
      if (/^\s*(?:config\.bat|\*\.bat|temp_auto_push\.bat|\.vscode\/tasks\.json)\s*$/i.test(t)) {
        out.push(befund({ regel: 'project/gitignore-hide', stufe: 'warn', datei: pfad, zeile, text: t, warum: 'A .gitignore entry the campaign uses to keep its scripts out of the diff.', quelle: Q }));
      }
    }
  }
  if (!pfad.includes('/') && /\.(?:bat|cmd|ps1|vbs|sh)$/i.test(name) && datei.status === 'added' && !kontext.scan) {
    out.push(befund({ regel: 'project/new-script-in-root', stufe: 'warn', datei: pfad, warum: 'New shell or batch script in the repository root. Read it before anyone runs it.', quelle: Q }));
  }
  return out;
}
