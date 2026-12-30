#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { githubToken, client, parsePrRef } from '../lib/github.mjs';
import { pruefePr, pruefeLokal } from '../lib/pruefung.mjs';
import { pruefeDiff, pruefeScan, repoPfad, repoWurzel, pfadAb } from '../lib/lokal.mjs';
import { pruefePatch, liesPatch } from '../lib/patchdatei.mjs';
import { toConsole, fuersLog } from '../lib/bericht/konsole.mjs';
import { toMarkdown } from '../lib/bericht/markdown.mjs';
import { toSarif } from '../lib/bericht/sarif.mjs';
import { toJson } from '../lib/bericht/json.mjs';
import { STUFEN } from '../lib/befund.mjs';
import { saeubere } from '../lib/diff.mjs';
import { configPruefe, configZeige } from '../lib/konfig/befehl.mjs';
import { neuerName } from '../lib/konfig/alte-namen.mjs';
import { konfigAusMergeBase } from '../lib/konfig/git.mjs';
import { selbsttest, gueltigesDatum } from '../lib/selbsttest/index.mjs';

const HILFE = `schleuse – gate for incoming pull requests (PolinRider-style repo poisoning)

Usage (from a clone, "schleuse" is short for: node <clone>/bin/schleuse.mjs):
  schleuse pr <owner/repo#123 | PR URL>   check a pull request via the GitHub API (never checks out or runs it)
  schleuse files <path...>                check local files as if they were fully added
  schleuse config check [file]            validate a .schleuse.json (default ./.schleuse.json)
  schleuse config show [file]             print the effective configuration (defaults + file + --fail-on)
  schleuse diff [range]                   check a local commit range via git, no network (a..b, a...b, or one revision;
                                          default: HEAD against the merge-base with main/master)
  schleuse scan [path]                    check every git-tracked file of HEAD in a checked-out repo, no network
  schleuse patch <file | ->               check the output of git diff or git format-patch as text, without applying it
                                          (- reads standard input)
  schleuse selftest                       run every rule against the bundled, defused corpus and print
                                          hit rate and false-alarm rate per rule, no network

Options:
  --fail-on block|warn|info   exit 1 at this severity or higher (default: failOn from .schleuse.json, else block)
  --repo <path>               repository for diff (default: current directory)
  --base <ref>                files/config show: read .schleuse.json from the merge-base with <ref>, never from the working tree;
                              diff/scan: main branch for the base (default: origin/HEAD, main, master)
  --json <path>               write findings as JSON
  --md <path>                 write a Markdown report
  --sarif <path>              write a SARIF 2.1.0 report (GitHub code scanning)
  -h, --help                  this help

Selftest options:
  --format text|md|json       output format (md = the page docs/METRICS.md)
  --rule <id|family/*>        only these rules (repeatable or comma-separated)
  --date YYYY-MM-DD           generation date written into the md page (default: today)
  --corpus <dir>              another corpus directory (default: the bundled one)
  Exit codes: 0 passed, 1 an expected finding is missing, a good case raises warn or higher, or the corpus breaks
  a hygiene rule (deviations marked as known in the case file are listed but do not fail; a known
  deviation that no longer occurs does); 2 usage error or malformed corpus.

Order: --fail-on > .schleuse.json (base branch only; for pr via API at the target commit) > defaults.
Token: GITHUB_TOKEN, GH_TOKEN or \`gh auth token\`. Exit codes: 0 clean/below threshold, 1 findings at threshold, 2 usage/API error.
`;

// Alte deutsche Namen laufen weiter, stehen aber nicht mehr in der Hilfe.
const ALTE_BEFEHLE = new Map([['selbsttest', 'selftest']]);
const ALTE_UNTERBEFEHLE = new Map([['pruefe', 'check'], ['zeige', 'show']]);

// `patch` steht für sich: kein Repo, keine Basis. Jeder andere gesetzte Schalter ist ein Irrtum und wird nicht still übergangen.
const PATCH_SCHALTER = new Set(['befehl', 'ziel', 'failOn', 'json', 'md', 'sarif']);
function patchArgs(o) {
  if (Object.entries(o).some(([k, v]) => !PATCH_SCHALTER.has(k) && v !== null && v.length !== 0)) throw new Error('patch: only --fail-on, --json, --md and --sarif apply, a patch is checked on its own');
  if (o.failOn !== null && !STUFEN.includes(o.failOn)) throw new Error('--fail-on must be block, warn or info');
  if (o.ziel.length !== 1) throw new Error('Which patch? e.g. schleuse patch change.patch, or schleuse patch - for standard input');
  return o;
}

export function parseArgs(argv) {
  const o = { befehl: null, ziel: [], failOn: null, base: null, json: null, md: null, sarif: null, repo: null, format: null, regel: [], datum: null, korpus: null };
  let ende = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => { if (i + 1 >= argv.length) throw new Error(`Option ${a} needs a value`); return argv[++i]; };
    if (ende) { if (!o.befehl) o.befehl = a; else o.ziel.push(a); }
    else if (a === '--') ende = true;
    else if (a === '-h' || a === '--help') return { ...o, befehl: 'help' };
    else if (a === '--fail-on') o.failOn = next();
    else if (a === '--repo') o.repo = next();
    else if (a === '--base') o.base = next();
    else if (a === '--json') o.json = next();
    else if (a === '--md') o.md = next();
    else if (a === '--sarif') o.sarif = next();
    else if (a === '--format') o.format = next();
    else if (a === '--rule' || a === '--regel') o.regel.push(next());
    else if (a === '--date' || a === '--datum') o.datum = next();
    else if (a === '--corpus' || a === '--korpus') o.korpus = next();
    else if (a.startsWith('-') && !(a === '-' && o.befehl === 'patch')) throw new Error(`Unknown option ${a}`);
    else if (!o.befehl) o.befehl = a;
    else o.ziel.push(a);
  }
  if (o.befehl === 'patch') return patchArgs(o);
  if (!o.befehl) return { ...o, befehl: 'help' };
  o.befehl = neuerName(ALTE_BEFEHLE, o.befehl);
  if (!['pr', 'files', 'diff', 'scan', 'config', 'selftest'].includes(o.befehl)) throw new Error(`Unknown command ${o.befehl}`);
  const nurSelbsttest = o.format !== null || o.regel.length || o.datum !== null || o.korpus !== null;
  if (o.befehl === 'selftest') {
    if (o.ziel.length) throw new Error('selftest takes no arguments');
    if (o.failOn !== null || o.base || o.json || o.md || o.sarif || o.repo) throw new Error('selftest: only --format, --rule, --date and --corpus apply');
    if (o.format !== null && !['text', 'md', 'json'].includes(o.format)) throw new Error('--format must be text, md or json');
    if (o.datum !== null && !gueltigesDatum(o.datum)) throw new Error('--date must be a valid date YYYY-MM-DD');
    return o;
  }
  if (nurSelbsttest) throw new Error('--format, --rule, --date and --corpus only apply to selftest');
  if (o.failOn !== null && !STUFEN.includes(o.failOn)) throw new Error('--fail-on must be block, warn or info');
  if (o.befehl === 'config') {
    if (o.ziel.length) o.ziel[0] = neuerName(ALTE_UNTERBEFEHLE, o.ziel[0]);
    if (!['check', 'show'].includes(o.ziel[0])) throw new Error('Which config command? schleuse config check|show [file]');
    if (o.ziel.length > 2) throw new Error('At most one file');
    return o;
  }
  if ((o.befehl === 'diff' || o.befehl === 'scan') && o.ziel.length > 1) throw new Error(`${o.befehl}: at most one argument`);
  if (o.befehl !== 'diff' && o.befehl !== 'scan' && !o.ziel.length) throw new Error(o.befehl === 'pr' ? 'Which PR? e.g. schleuse pr owner/repo#123' : 'Which files?');
  return o;
}

export function exitCode(ergebnis, failOn) {
  const rang = (s) => STUFEN.indexOf(s);
  return ergebnis.befunde.some((b) => rang(b.stufe) >= rang(failOn || ergebnis.konfig?.failOn || 'block')) ? 1 : 0;
}

// Läuft die CLI selbst in einem Actions-Workflow, landet ihre Ausgabe im Job-Log: dann wie in der Action entschärfen.
const fuersTerminal = (s) => (process.env.GITHUB_ACTIONS === 'true' ? fuersLog(s) : s);

async function schreibeBerichte(o, ergebnis) {
  const fehler = [];
  const schreibe = async (option, pfad, text) => {
    if (!pfad) return;
    try { await writeFile(pfad, text()); } catch (e) { fehler.push(`Could not write ${option} ${pfad}: ${e.code === 'ENOENT' ? 'the folder does not exist' : e.message}`); }
  };
  await schreibe('--json', o.json, () => JSON.stringify(toJson(ergebnis), null, 1));
  await schreibe('--md', o.md, () => toMarkdown(ergebnis));
  await schreibe('--sarif', o.sarif, () => JSON.stringify(toSarif(ergebnis), null, 1));
  if (fehler.length) throw new Error(fehler.join('; '));
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.befehl === 'help') { process.stdout.write(HILFE); return 0; }
  const log = (s) => process.stderr.write(fuersTerminal(`  · ${s}\n`));
  if (o.befehl === 'config') return configBefehl(o);
  if (o.befehl === 'selftest') {
    const r = await selbsttest({ korpus: o.korpus ? path.resolve(o.korpus) : undefined, regeln: o.regel, format: o.format || 'text', datum: o.datum });
    process.stdout.write(r.stdout.endsWith('\n') ? r.stdout : r.stdout + '\n');
    return r.code;
  }
  let ergebnis;
  const eingaben = { failOn: o.failOn };
  if (o.befehl === 'pr') {
    if (o.ziel.length > 1) throw new Error('One PR at a time');
    const ref = parsePrRef(o.ziel[0]);
    const token = await githubToken();
    if (!token) log('no GitHub token found: GitHub allows 60 requests per hour without one (set GITHUB_TOKEN or run gh auth login)');
    ergebnis = await pruefePr(client({ token, log }), ref, { log, eingaben });
  } else if (o.befehl === 'diff') {
    ergebnis = await pruefeDiff(repoPfad(o.repo), o.ziel[0], { log, basis: o.base, eingaben });
  } else if (o.befehl === 'scan') {
    ergebnis = await pruefeScan(repoPfad(o.ziel[0]), { log, basis: o.base, eingaben });
  } else if (o.befehl === 'patch') {
    ergebnis = await pruefePatch(await liesPatch(o.ziel[0]), { name: o.ziel[0], eingaben });
  } else {
    const dateien = [];
    const wurzel = repoWurzel(process.cwd());
    for (const p of o.ziel) dateien.push({ pfad: pfadAb(wurzel ?? process.cwd(), path.resolve(p)), bytes: await readFile(p) });
    // Konfiguration nur mit --base, und dann vom Merge-Base, nie aus dem Arbeitsstand.
    const basisText = o.base ? (await konfigAusMergeBase(o.base)).text : undefined;
    ergebnis = await pruefeLokal(dateien, { basisText, eingaben });
    // meta.hinweise ist dieselbe Liste, die auch die Berichte lesen.
    if (!wurzel) ergebnis.meta.hinweise.push('This folder is not inside a git repository, so file names count from here. Rules for certain paths (.vscode/tasks.json, .github/workflows/, ...) only match if you call this from the top folder of the project.');
  }
  console.log(fuersTerminal(toConsole(ergebnis))); // zuerst: Ein falscher Berichtspfad darf das Ergebnis nicht verschlucken
  await schreibeBerichte(o, ergebnis);
  return exitCode(ergebnis, o.failOn);
}

async function configBefehl(o) {
  const [unter, datei] = o.ziel;
  let text = null;
  let quelle = 'file';
  if (unter === 'show' && o.base) {
    const r = await konfigAusMergeBase(o.base);
    text = r.text; quelle = `merge-base ${r.basis.slice(0, 7)}`;
  } else {
    const pfad = datei || '.schleuse.json';
    try { text = await readFile(pfad); } catch (e) {
      if (unter === 'show' && !datei && e.code === 'ENOENT') text = null;
      else throw new Error(`${pfad} not readable: ${e.code || e.message}`);
    }
    if (unter === 'show' && text) process.stderr.write('  · Note: this is the file in the working tree. When it checks a PR, Schleuse reads it only from the base branch (--base <ref> shows that one).\n');
  }
  const r = unter === 'check' ? configPruefe(text, datei || '.schleuse.json') : configZeige(text, { failOn: o.failOn, quelle });
  process.stdout.write(fuersTerminal(r.stdout)); process.stderr.write(fuersTerminal(r.stderr));
  return r.code;
}

export function istHauptmodul(argv1 = process.argv[1]) {
  try { return Boolean(argv1) && realpathSync(argv1) === fileURLToPath(import.meta.url); } catch { return false; }
}

if (istHauptmodul()) {
  // exitCode statt exit(): sonst wird die Ausgabe in Pipes bei 64 KB abgeschnitten.
  main().then((code) => { process.exitCode = code; }).catch((e) => { console.error(fuersTerminal(`schleuse: ${saeubere(e.message)}`)); process.exitCode = 2; });
}
