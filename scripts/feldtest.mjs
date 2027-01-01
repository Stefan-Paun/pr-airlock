#!/usr/bin/env node
// Wiederholbarer Feldtest: echte gemergte PRs großer Projekte gegen die eigenen Regeln, um Fehlalarme zu zählen.
//
//   list    PR-Liste per GraphQL holen (nur lesend) und mit Base-/Head-SHA ins Manifest schreiben
//   run     jeden PR des Manifests lokal prüfen: Teil-Klone (blob:none), dann `schleuse diff base...head`
//   api     dieselben PRs über die GitHub-API prüfen (der Weg der Action) und die Unterschiede zu `run` speichern
//   report  docs/FIELD-TEST.md aus Manifest, Ergebnis und Einordnung bauen (ohne Netz)
//
// Fremder Code wird nie ausgecheckt oder ausgeführt: Die Klone sind bare, gelesen werden nur git-Objekte.
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { client, githubToken } from '../lib/github.mjs';
import { git, gitUmgebung } from '../lib/git.mjs';
import { pruefeDiff } from '../lib/lokal.mjs';
import { VERSION } from '../lib/version.mjs';
import { pruefePr } from '../lib/pruefung.mjs';
import { hoechsteStufe } from '../lib/befund.mjs';
import { MAX_BLOBS, BLOB_BUDGET } from '../lib/regeln/index.mjs';

// Die Projekte des ersten Feldtests vom 1.11.2026.
export const PROJEKTE = ['vercel/next.js', 'tailwindlabs/tailwindcss', 'shadcn-ui/ui', 'nestjs/nest', 'prisma/prisma'];
const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ORT = {
  manifest: path.join(WURZEL, 'docs/field-test/manifest.json'),
  ergebnis: path.join(WURZEL, 'docs/field-test/results.json'),
  einordnung: path.join(WURZEL, 'docs/field-test/classification.json'),
  api: path.join(WURZEL, 'docs/field-test/api-check.json'),
  seite: path.join(WURZEL, 'docs/FIELD-TEST.md'),
};
const KLONE = path.join(os.homedir(), '.cache/schleuse-feldtest');
const MAX_GB = 3;
const SHA = /^[0-9a-f]{40}$/;
export const URTEILE = ['attack', 'true-but-harmless', 'false-alarm'];

const lies = async (datei) => JSON.parse(await readFile(datei, 'utf8'));
const schreib = (datei, daten) => writeFile(datei, JSON.stringify(daten, null, 1) + '\n');
const log = (s) => process.stderr.write(`  · ${s}\n`);

// ---------- list ----------

const ABFRAGE = `query($owner:String!,$name:String!,$zweig:String,$anzahl:Int!){
  repository(owner:$owner,name:$name){ defaultBranchRef{name}
    pullRequests(states:MERGED,baseRefName:$zweig,first:$anzahl,orderBy:{field:CREATED_AT,direction:DESC}){
      nodes{ number createdAt mergedAt changedFiles isCrossRepository baseRefOid headRefOid author{__typename} } } } }`;

async function graphql(token, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'User-Agent': `schleuse/${VERSION}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: ABFRAGE, variables }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || json?.errors || !json?.data?.repository) throw new Error(`GraphQL ${res.status}: ${JSON.stringify(json?.errors ?? json).slice(0, 200)}`);
  return json.data.repository;
}

async function list({ anzahl }) {
  const token = await githubToken();
  if (!token) throw new Error('GraphQL needs a token (GITHUB_TOKEN or gh auth token)');
  const prs = [];
  for (const repo of PROJEKTE) {
    const [owner, name] = repo.split('/');
    const zweig = (await graphql(token, { owner, name, zweig: null, anzahl: 1 })).defaultBranchRef.name;
    const { pullRequests } = await graphql(token, { owner, name, zweig, anzahl });
    // Keine Titel und keine Namen: für den Test zählt nur, ob ein Bot der Autor ist.
    for (const p of pullRequests.nodes) {
      prs.push({ repo, number: p.number, createdAt: p.createdAt, mergedAt: p.mergedAt, base: p.baseRefOid, head: p.headRefOid,
        changedFiles: p.changedFiles, fork: p.isCrossRepository, bot: p.author?.__typename === 'Bot' });
    }
    log(`${repo}: ${pullRequests.nodes.length} merged PRs into ${zweig}`);
  }
  const manifest = { created: new Date().toISOString().slice(0, 10), selection: `the ${anzahl} most recently opened merged pull requests into the default branch of each project`, prs };
  pruefeManifest(manifest);
  await schreib(ORT.manifest, manifest);
}

/** Das Manifest landet in git-Argumenten und Pfaden, also streng prüfen. */
export function pruefeManifest(m) {
  if (!Array.isArray(m?.prs) || !m.prs.length) throw new Error('Manifest without PRs');
  const gesehen = new Set();
  for (const p of m.prs) {
    const wer = `${p.repo}#${p.number}`;
    if (!/^\w[\w.-]*\/\w[\w.-]*$/.test(p.repo) || !Number.isInteger(p.number) || p.number < 1) throw new Error(`Manifest: bad PR ${wer}`);
    if (!SHA.test(p.base) || !SHA.test(p.head)) throw new Error(`Manifest: ${wer} needs full base and head SHAs`);
    if (gesehen.has(wer)) throw new Error(`Manifest: ${wer} is listed twice`);
    gesehen.add(wer);
  }
  return m;
}

// ---------- run ----------

async function ordnerGroesse(dir) {
  let summe = 0;
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) summe += await ordnerGroesse(p);
    else summe += (await stat(p).catch(() => ({ size: 0 }))).size; // git räumt temporäre Dateien nebenbei weg
  }
  return summe;
}

/** git mit Netz, nur für clone und fetch über https. Bricht ab, sobald der Klon-Ordner die Grenze überschreitet. */
function gitNetz(args, { cwd, eingabe = '', ordner, maxBytes }) {
  const schalter = ['-c', `core.hooksPath=${os.devNull}`, '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always'];
  return new Promise((resolve, reject) => {
    const kind = spawn('git', [...schalter, ...args], { cwd, env: { ...gitUmgebung(), GIT_ALLOW_PROTOCOL: 'https', GIT_NO_LAZY_FETCH: '0' }, stdio: ['pipe', 'ignore', 'pipe'] });
    let fehler = ''; let zuGross = false;
    const wache = setInterval(async () => {
      if (await ordnerGroesse(ordner) > maxBytes) { zuGross = true; kind.kill('SIGTERM'); }
    }, 5000);
    kind.stderr.on('data', (d) => { fehler = (fehler + d).slice(-600); });
    kind.stdin.on('error', () => {});
    kind.stdin.end(eingabe);
    kind.on('error', (e) => { clearInterval(wache); reject(e); });
    kind.on('close', (code) => {
      clearInterval(wache);
      if (zuGross) reject(new Error(`Clones are larger than ${(maxBytes / 1024 ** 3).toFixed(1)} GB, stopped`));
      else if (code !== 0) reject(new Error(`git ${args[0]} failed: ${fehler.trim()}`));
      else resolve();
    });
  });
}

/** Welche dieser Objekte fehlen im Klon? Ohne Nachladen, sonst holte git jedes einzeln. */
function fehlende(dir, shas) {
  return new Promise((resolve, reject) => {
    const kind = spawn('git', ['-c', 'protocol.allow=never', 'cat-file', '--batch-check'], { cwd: dir, env: { ...gitUmgebung(), GIT_NO_LAZY_FETCH: '1' }, stdio: ['pipe', 'pipe', 'ignore'] });
    let aus = '';
    kind.stdout.on('data', (d) => { aus += d; });
    kind.on('error', reject);
    kind.on('close', () => resolve(aus.split('\n').filter((z) => z.endsWith(' missing')).map((z) => z.split(' ')[0])));
    kind.stdin.end(shas.join('\n') + '\n');
  });
}

async function holeObjekte(dir, shas, netz, extra = []) {
  const fehlt = await fehlende(dir, [...new Set(shas)]);
  for (let i = 0; i < fehlt.length; i += 1000) {
    await gitNetz([...extra, 'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--recurse-submodules=no', '--filter=blob:none', '--stdin', 'origin'],
      { cwd: dir, eingabe: fehlt.slice(i, i + 1000).join('\n') + '\n', ...netz });
  }
  return fehlt.length;
}

async function projektPruefen(repo, prs, netz) {
  const dir = path.join(netz.ordner, repo.replace('/', '__') + '.git');
  if (!await stat(path.join(dir, 'HEAD')).catch(() => null)) {
    log(`${repo}: partial clone …`);
    await gitNetz(['clone', '--quiet', '--bare', '--single-branch', '--no-tags', '--filter=blob:none', `https://github.com/${repo}.git`, dir], netz);
  }
  await holeObjekte(dir, prs.flatMap((p) => [p.base, p.head]), netz);

  // Alle Inhalte, die der Diff braucht, in einem Rutsch holen; die Prüfung selbst läuft danach ohne Netz.
  const blobs = [];
  for (const p of prs) {
    p.mergeBase = (await git(dir, ['merge-base', p.base, p.head], { max: 1024 })).bytes.toString('utf8').trim();
    const roh = (await git(dir, ['diff', '--raw', '--no-renames', '--no-abbrev', '--ignore-submodules=all', '-z', p.mergeBase, p.head, '--'])).bytes.toString('utf8').split('\0');
    for (const z of roh) {
      const m = /^:(\d+) (\d+) ([0-9a-f]{40}) ([0-9a-f]{40}) [A-Z]/.exec(z);
      if (m) blobs.push(...[[m[1], m[3]], [m[2], m[4]]].filter(([modus, sha]) => modus !== '160000' && !/^0+$/.test(sha)).map(([, sha]) => sha));
    }
  }
  const neu = await holeObjekte(dir, blobs, netz, ['-c', 'fetch.negotiationAlgorithm=noop']);
  log(`${repo}: ${neu} blobs fetched, checking ${prs.length} PRs`);

  const zeilen = [];
  for (const p of prs) {
    const e = await pruefeDiff(dir, `${p.base}...${p.head}`, { ausFork: p.fork, grenzen: { maxBlobs: MAX_BLOBS, budget: BLOB_BUDGET } });
    zeilen.push({ repo, number: p.number, mergeBase: p.mergeBase, files: e.meta.dateien, ...kurz(e.befunde) });
  }
  return zeilen;
}

/** Nur Regel, Stufe, Ort: keine Auszüge aus fremdem Code. Feste Reihenfolge, damit zwei Läufe vergleichbar sind. */
export function kurz(befunde) {
  const findings = befunde.map((b) => ({ rule: b.regel, level: b.stufe, file: b.datei, line: b.zeile }))
    .sort((a, b) => (schluessel({}, a) < schluessel({}, b) ? -1 : 1));
  return { level: findings.length ? hoechsteStufe(befunde) : 'clean', findings };
}

const prName = (p) => `${p.repo}#${p.number}`;
export const schluessel = (p, f) => `${prName(p)} ${f.rule} ${f.file}`;

/** Unterschiede zweier Ergebnislisten als lesbare Zeilen (leer = gleich). */
export function vergleiche(alt, neu) {
  const b = new Map(neu.map((z) => [prName(z), JSON.stringify(z)]));
  const a = new Map(alt.map((z) => [prName(z), JSON.stringify(z)]));
  return [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k))
    .map((k) => `${k}: ${a.has(k) && b.has(k) ? 'differs' : a.has(k) ? 'missing in the new run' : 'new'}`);
}

async function run({ klone, maxGb, check }) {
  const { prs } = pruefeManifest(await lies(ORT.manifest));
  await mkdir(klone, { recursive: true });
  const netz = { ordner: klone, maxBytes: maxGb * 1024 ** 3 };
  const neu = [];
  for (const repo of new Set(prs.map((p) => p.repo))) neu.push(...await projektPruefen(repo, prs.filter((p) => p.repo === repo), netz));
  log(`clones: ${(await ordnerGroesse(klone) / 1024 ** 3).toFixed(2)} GB in ${klone}`);
  if (!check) { await schreib(ORT.ergebnis, neu); console.log(uebersicht(prs, neu)); return 0; }
  const anders = vergleiche(await lies(ORT.ergebnis), neu);
  console.log(anders.length ? anders.join('\n') : `Same result as docs/field-test/results.json for all ${neu.length} PRs.`);
  return anders.length ? 1 : 0;
}

// ---------- api ----------

/**
 * Dieselben PRs noch einmal auf dem Weg der Action. Nötig, weil GitHub bei großen Diffs den Patch weglässt, git aber nicht.
 * Braucht mehrere Abrufe je PR; gespeichert werden nur die Unterschiede zum lokalen Lauf.
 */
async function api() {
  const gh = client({ token: await githubToken(), log });
  const ergebnis = await lies(ORT.ergebnis);
  const differences = [];
  for (const [i, z] of ergebnis.entries()) {
    const [owner, repo] = z.repo.split('/');
    let e;
    for (let versuch = 1; !e; versuch++) {
      try { e = await pruefePr(gh, { owner, repo, nummer: z.number }); } catch (f) {
        if (versuch === 3) throw new Error(`${prName(z)}: ${f.message}`);
        log(`${prName(z)}: ${f.message}, trying again`);
        await new Promise((r) => setTimeout(r, 10000));
      }
    }
    const ueberApi = kurz(e.befunde);
    if (JSON.stringify(ueberApi.findings) !== JSON.stringify(z.findings)) differences.push({ repo: z.repo, number: z.number, ...ueberApi });
    if ((i + 1) % 50 === 0) log(`${i + 1}/${ergebnis.length} PRs, ${differences.length} different`);
  }
  await schreib(ORT.api, { created: new Date().toISOString().slice(0, 10), checked: ergebnis.length, differences });
  console.log(uebersicht((await lies(ORT.manifest)).prs, apiErgebnis(ergebnis, { differences })));
  return 0;
}

/** Ergebnis auf dem API-Weg: das lokale, mit den gespeicherten Unterschieden darübergelegt. */
export function apiErgebnis(ergebnis, { differences }) {
  const anders = new Map(differences.map((d) => [prName(d), d]));
  return ergebnis.map((z) => { const d = anders.get(prName(z)); return d ? { ...z, level: d.level, findings: d.findings } : z; });
}

// ---------- report ----------

/** Zählt PRs je Projekt nach höchster Stufe. Jeder PR zählt genau einmal. */
export function tabelle(prs, ergebnis) {
  const zeile = (name, teil, liste) => {
    const n = (s) => teil.filter((z) => z.level === s).length;
    return { name, prs: teil.length, bots: liste.filter((p) => p.bot).length, forks: liste.filter((p) => p.fork).length,
      files: teil.reduce((s, z) => s + z.files, 0), block: n('block'), warn: n('warn'), info: n('info'), clean: n('clean') };
  };
  const repos = [...new Set(prs.map((p) => p.repo))];
  return [...repos.map((r) => zeile(r, ergebnis.filter((z) => z.repo === r), prs.filter((p) => p.repo === r))), zeile('**total**', ergebnis, prs)];
}

export function uebersicht(prs, ergebnis) {
  return ['| Project | PRs | by bots | from forks | files | block | warn | info only | no finding |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...tabelle(prs, ergebnis).map((z) => `| ${z.name} | ${z.prs} | ${z.bots} | ${z.forks} | ${z.files} | ${z.block} | ${z.warn} | ${z.info} | ${z.clean} |`)].join('\n');
}

/** Alle Befunde beider Wege, jeder einmal. `weg`: auf welchem Weg er auftrat. */
export function alleBefunde(ergebnis, apiCheck) {
  const alle = new Map();
  const sammle = (liste, weg) => liste.forEach((z) => z.findings.forEach((f) => {
    const k = schluessel(z, f);
    alle.set(k, { z, f, k, weg: alle.has(k) ? 'both' : weg });
  }));
  sammle(ergebnis, 'git only');
  sammle(apiErgebnis(ergebnis, apiCheck), 'API only');
  return [...alle.values()];
}

/** Jeder Befund braucht genau eine Einordnung; überzählige Einträge sind ebenfalls ein Fehler. */
export function pruefeEinordnung(ergebnis, apiCheck, einordnung) {
  const erwartet = new Set(alleBefunde(ergebnis, apiCheck).map((a) => a.k));
  const fehler = [];
  for (const k of erwartet) if (!einordnung[k]) fehler.push(`not classified: ${k}`);
  for (const [k, v] of Object.entries(einordnung)) {
    if (!erwartet.has(k)) fehler.push(`classified, but not a finding: ${k}`);
    if (!URTEILE.includes(v.verdict) || !v.why?.trim()) fehler.push(`verdict or reason missing: ${k}`);
  }
  return fehler;
}

const zelle = (s) => String(s).replace(/\|/g, '\\|');

export function seite(manifest, ergebnis, einordnung, apiCheck) {
  const alle = alleBefunde(ergebnis, apiCheck).map((a) => ({ ...a, u: einordnung[a.k] }));
  const regeln = [...new Set(alle.map((a) => a.f.rule))].sort();
  const zaehl = (liste, v) => liste.filter((a) => a.u.verdict === v).length;
  return `# Field test

Generated by \`node scripts/feldtest.mjs report\` from [\`field-test/\`](field-test/). Do not edit by hand.

PR list from ${manifest.created}: ${manifest.selection}. ${manifest.prs.length} pull requests, opened between ${manifest.prs.map((p) => p.createdAt).sort()[0].slice(0, 10)} and ${manifest.prs.map((p) => p.createdAt).sort().at(-1).slice(0, 10)}. Each PR counts once, under its highest severity.

## Through the GitHub API

What the action and \`schleuse pr\` report. Checked on ${apiCheck.created}, all ${apiCheck.checked} PRs.

${uebersicht(manifest.prs, apiErgebnis(ergebnis, apiCheck))}

## Through git

What the repeatable run reports: the same rules and limits on partial clones, without an API call per PR.

${uebersicht(manifest.prs, ergebnis)}

The two ways differ for ${apiCheck.differences.length} of ${apiCheck.checked} PRs. GitHub leaves out the diff of some large files, and Schleuse then says \`check/incomplete\`; git always has the diff.

## Findings by rule

Findings of both ways, each counted once. Each was classified by an AI assistant (Claude) that read the diff, not by a person. *True but harmless*: what the rule says is correct (for example, a workflow file really was changed from a fork), but the change is ordinary. *False alarm*: what the rule says or suspects is not the case.

| Rule | Findings | PRs | Attack | True but harmless | False alarm |
|---|---:|---:|---:|---:|---:|
${regeln.map((r) => { const t = alle.filter((a) => a.f.rule === r); return `| \`${r}\` | ${t.length} | ${new Set(t.map((a) => prName(a.z))).size} | ${URTEILE.map((v) => zaehl(t, v)).join(' | ')} |`; }).join('\n')}
| **total** | ${alle.length} | ${new Set(alle.map((a) => prName(a.z))).size} | ${URTEILE.map((v) => zaehl(alle, v)).join(' | ')} |

## Every finding

| PR | Severity | Rule | File | Seen by | Verdict | Why |
|---|---|---|---|---|---|---|
${alle.map(({ z, f, u, weg }) => `| [${prName(z)}](https://github.com/${z.repo}/pull/${z.number}) | ${f.level} | \`${f.rule}\` | \`${zelle(f.file)}\`${f.line ? `:${f.line}` : ''} | ${weg} | ${u.verdict.replaceAll('-', ' ')} | ${zelle(u.why)} |`).join('\n')}

## Repeat it

\`\`\`sh
node scripts/feldtest.mjs run --check    # same PRs from the manifest through git, exit 1 if any finding differs
node scripts/feldtest.mjs api            # same PRs through the API, several requests per PR
node scripts/feldtest.mjs list           # new PR list (then run, api, classify, report)
\`\`\`

The clones go to \`~/.cache/schleuse-feldtest\` (\`--dir\` to change), at most ${MAX_GB} GB. A repeat needs the commits to be still available on GitHub. The API run depends on which diffs GitHub leaves out, so its numbers are not guaranteed to repeat.

## What the numbers do not say

They are about false alarms in five JavaScript and TypeScript projects over a short period. They say nothing about how many attacks are found. That none of these PRs is an attack rests on two things: the projects merged them, and the findings were read. PRs without a finding were not read.
`;
}

async function report() {
  const [m, e, k, a] = await Promise.all([lies(ORT.manifest), lies(ORT.ergebnis), lies(ORT.einordnung), lies(ORT.api)]);
  const fehler = pruefeEinordnung(e, a, k);
  if (fehler.length) { console.error(fehler.join('\n')); return 1; }
  await writeFile(ORT.seite, seite(pruefeManifest(m), e, k, a));
  console.log(uebersicht(m.prs, apiErgebnis(e, a)));
  return 0;
}

// ---------- Aufruf ----------

async function main([befehl, ...rest]) {
  const o = { anzahl: 100, klone: KLONE, maxGb: MAX_GB, check: false };
  while (rest.length) {
    const a = rest.shift();
    if (a === '--check') o.check = true;
    else if (a === '--dir' && rest.length) o.klone = path.resolve(rest.shift());
    else if (a === '--per-project' && rest.length) o.anzahl = Number(rest.shift());
    else throw new Error(`Unknown option ${a}`);
  }
  if (!Number.isInteger(o.anzahl) || o.anzahl < 1 || o.anzahl > 100) throw new Error('--per-project must be 1 to 100');
  const befehle = { list, run, api, report };
  if (!Object.hasOwn(befehle, befehl ?? '')) throw new Error('Usage: node scripts/feldtest.mjs list|run|api|report [--per-project n] [--dir path] [--check]');
  return befehle[befehl](o);
}

// Node löst Symlinks in import.meta.url auf, in argv[1] nicht (macOS: /tmp ist einer). Ohne realpath liefe main nicht, und der Lauf sähe bestanden aus.
function istHauptmodul(argv1 = process.argv[1]) {
  try { return Boolean(argv1) && realpathSync(argv1) === fileURLToPath(import.meta.url); } catch { return false; }
}

if (istHauptmodul()) {
  main(process.argv.slice(2)).then((c) => { process.exitCode = c ?? 0; }).catch((e) => { console.error(`feldtest: ${e.message}`); process.exitCode = 2; });
}
