// Projekt-Hygiene: Workflow-Änderungen aus Forks, versteckte Skripte, .gitignore-Tricks.
import { befund } from '../befund.mjs';
import { dateiname } from '../diff.mjs';

const Q = 'OSM dossier (config.bat in .gitignore) and GitHub Actions security guide';

export const istWorkflow = (pfad) => /^\.github\/workflows\//.test(pfad);
export const istAktiverWorkflow = (pfad) => /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(pfad);

// Ausdrücke, die sicher auf den Code des PRs zeigen, und solche, denen man es nicht ansieht.
const PR_KOPF = /pull_request\s*\.\s*(?:head\b|merge_commit_sha)|refs\/pull\//i;
const UNKLAR = /github\s*\.\s*head_ref|\$\{\{[^}]{0,200}\b(?:env|steps|needs|inputs)\s*\./i;
const PR_PER_SHELL = /\bgh\s+pr\s+checkout\b|\bgit\s+(?:fetch|pull|checkout|switch)\b[^\n]{0,300}(?:\bpull\/|pull_request\.head\b)|\b(?:git|gh\s+repo)\s+clone\b[^\n]{0,300}(?:pull_request\.head\b|github\.head_ref\b)/i;

// Git mit einer Variablen statt eines Namens, außer sie nennt die Basis. Nur auffällig, wenn die Datei den PR-Head überhaupt erwähnt.
const GIT_VARIABLE = /\bgit\s+(?:fetch|pull|checkout|switch|reset|merge)\b[^\n]{0,300}?\$(?!\{?GITHUB_BASE_REF\b|\{\{\s*github\s*\.\s*(?:base_ref|event\s*\.\s*pull_request\s*\.\s*base)\b)/i;
const NENNT_KOPF = /pull_request\s*\.\s*head\b|github\s*\.\s*head_ref/i;

/** Zeilen ohne Kommentare und Leerzeilen. `#` in Anführungszeichen bleibt stehen. */
const ohneKommentare = (text) => String(text).split(/\r\n?|\n/)
  .map((z) => z.replace(/("(?:[^"\\]|\\.)*(?:"|\\?$)|'[^']*(?:'|$))|(?:^|\s)#.*$/g, (t, s) => s ?? '')).filter((z) => z.trim());
const einzug = (z) => /^ */.exec(z)[0].length;

/** Die Schritte aller `steps:`-Listen, je als Zeilenblock. Bewusst einfach: nur Einrückung, kein YAML-Parser. */
function schritte(zeilen) {
  const out = [];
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
  }
  return out;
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

/** Holt ein Workflow mit pull_request_target den Code des PRs? { sicher: [...], unklar: [...] }, leer ohne diesen Trigger. */
export function pwnStellen(text) {
  const zeilen = ohneKommentare(text);
  const sicher = []; const unklar = [];
  // „event_name == 'pull_request_target'“ ist eine Abfrage, kein Trigger.
  const trigger = zeilen.some((z) => /pull_request_target/.test(z.replace(/event_name\s*[!=]=\s*['"]pull_request_target['"]/g, '')));
  if (trigger) {
    for (const block of schritte(zeilen)) {
      const alles = block.join('\n');
      if (/actions\/checkout/i.test(alles)) {
        for (const w of zielWerte(block)) { if (PR_KOPF.test(w)) sicher.push(w); else if (UNKLAR.test(w)) unklar.push(w); }
      }
      const befehle = alles.replace(/\\\n\s*/g, ' '); // Befehl über mehrere Zeilen, mit \ am Zeilenende
      const shell = PR_PER_SHELL.exec(befehle) || (NENNT_KOPF.test(text) && GIT_VARIABLE.exec(befehle));
      if (shell) unklar.push(shell[0]);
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
  return !YAML_SCHWER.test(zeilen.join('\n')) && zahl(zeilen) === zahl(schritte(zeilen).flat());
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
