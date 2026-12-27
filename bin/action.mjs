#!/usr/bin/env node
// Einstieg für die GitHub Action. Liest das Event, prüft den PR über die API, schreibt Summary/Outputs, optional einen Sticky-Kommentar.
import { readFile, writeFile, appendFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { client } from '../lib/github.mjs';
import { pruefePr } from '../lib/pruefung.mjs';
import { toMarkdown } from '../lib/bericht/markdown.mjs';
import { toSarif } from '../lib/bericht/sarif.mjs';
import { toConsole } from '../lib/bericht/konsole.mjs';
import { STUFEN, hoechsteStufe } from '../lib/befund.mjs';

/**
 * Fremdtext darf im Job-Log keinen Befehl an den Runner bilden. Er kennt zwei Formen: `::befehl::` am Zeilenanfang (auch nach
 * Weißraum) und die alte `##[befehl]` an jeder Stelle der Zeile. Ein Nullbreiten-Zeichen trennt beide
 * (auch falls .NET es beim Suchen überliest: Dann beginnt der Befehlsname mit `[` oder `:`, und so heißt keiner).
 * CR zuerst weg, sonst entsteht aus `#\r#[` danach doch noch ein Befehl.
 */
export function fuersLog(s) {
  return String(s).replace(/\r/g, '').replace(/^([^\S\n]|\u0085)*(?=::)/gm, '$&\u200b').replace(/##(?=\[)/g, '##\u200b');
}

export async function lauf({ env = process.env, fetchImpl = fetch, log = (s) => console.log(s), standWarteSek } = {}) {
  // Der Runner setzt INPUT_<NAME> in Großbuchstaben und lässt Bindestriche stehen (INPUT_FAIL-ON); @actions/core ersetzt nur Leerzeichen.
  const eingabe = (name, std = '') => String(env[`INPUT_${name.toUpperCase()}`] ?? env[`INPUT_${name.toUpperCase().replace(/-/g, '_')}`] ?? std).trim();
  const logSicher = (s) => log(fuersLog(s));
  const eventPfad = env.GITHUB_EVENT_PATH;
  if (!eventPfad) throw new Error('GITHUB_EVENT_PATH is missing. Is this running outside GitHub Actions?');
  const event = JSON.parse(await readFile(eventPfad, 'utf8'));
  const pr = event.pull_request;
  if (!pr) throw new Error(`No pull_request in the event (${env.GITHUB_EVENT_NAME || '?'}). Schleuse needs pull_request_target or pull_request.`);
  const [owner, repo] = String(env.GITHUB_REPOSITORY || event.repository?.full_name || '').split('/');
  if (!owner || !repo) throw new Error('Unknown repository (GITHUB_REPOSITORY)');
  const token = eingabe('token') || env.GITHUB_TOKEN || '';
  // Rangfolge: Eingabe fail-on (wenn gesetzt) > failOn in .schleuse.json (Basis-Stand) > block.
  const failOnEingabe = eingabe('fail-on') || null;
  if (failOnEingabe && !STUFEN.includes(failOnEingabe)) throw new Error('fail-on must be block, warn or info');
  const api = env.GITHUB_API_URL || 'https://api.github.com';
  const gh = client({ token, fetchImpl, api, log: (s) => logSicher(`  · ${s}`) });

  const ergebnis = await pruefePr(gh, { owner, repo, nummer: pr.number, headSha: pr.head?.sha }, { log: (s) => logSicher(`  · ${s}`), eingaben: { failOn: failOnEingabe }, standWarteSek });
  const failOn = ergebnis.konfig.failOn;
  const stufe = ergebnis.befunde.length ? hoechsteStufe(ergebnis.befunde) : 'none';
  logSicher(toConsole(ergebnis, { farben: false }));

  // Zwei Grenzen von GitHub: Kommentare höchstens 65 536 Zeichen, das Summary eines Schritts höchstens 1 MiB (darüber fällt es ganz weg).
  const bericht = toMarkdown(ergebnis);
  const markdown = kappe(bericht, 60_000);
  if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, kappeBytes(bericht, 1_000_000));
  if (env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT, `level=${stufe}\nfindings=${ergebnis.befunde.length}\n`);
  const sarifPfad = eingabe('sarif');
  if (sarifPfad) await writeFile(sarifPfad, JSON.stringify(toSarif(ergebnis), null, 1));

  if (eingabe('comment', 'false') === 'true') {
    try {
      const vorhandene = await gh.kommentare(owner, repo, pr.number);
      // Nur der eigene Kommentar zählt: vom Actions-Bot oder vom Inhaber des übergebenen Tokens (PAT). Ein Nachahmer mit dem Marker bleibt unberührt.
      const ich = await gh.ich();
      const meins = vorhandene.find((k) => typeof k.body === 'string' && k.body.startsWith('<!-- schleuse -->') && (k.user?.type === 'Bot' || /\[bot\]$/.test(k.user?.login || '') || (ich && k.user?.login === ich)));
      if (ergebnis.befunde.length) {
        if (meins) await gh.kommentarAendern(owner, repo, meins.id, markdown);
        else await gh.kommentarSetzen(owner, repo, pr.number, markdown);
      } else if (meins) {
        await gh.kommentarAendern(owner, repo, meins.id, markdown); // frühere Befunde sind weg → Kommentar auf „sauber“ setzen
      }
    } catch (e) {
      log(`::warning::Schleuse: could not post the comment (${fuersLog(e.message)}). The result still counts.`);
    }
  }

  const rang = (s) => STUFEN.indexOf(s);
  const durchgefallen = ergebnis.befunde.some((b) => rang(b.stufe) >= rang(failOn));
  if (durchgefallen) log(`::error::Schleuse: ${ergebnis.befunde.length} finding(s), highest level ${stufe}. Details in the job summary.`);
  return { ergebnis, stufe, durchgefallen };
}

const GEKUERZT = '\n\n_… shortened. The job log lists every finding._\n';

export function kappe(text, max) {
  return text.length <= max ? text : text.slice(0, max) + GEKUERZT;
}

/** Wie `kappe`, aber in UTF-8-Bytes; ein angeschnittenes letztes Zeichen fällt weg. */
export function kappeBytes(text, max) {
  const bytes = Buffer.from(text);
  return bytes.length <= max ? text : bytes.subarray(0, max).toString('utf8').replace(/\ufffd+$/, '') + GEKUERZT;
}

export function istHauptmodul(argv1 = process.argv[1]) {
  try { return Boolean(argv1) && realpathSync(argv1) === fileURLToPath(import.meta.url); } catch { return false; }
}

if (istHauptmodul()) {
  lauf().then(({ durchgefallen }) => { process.exitCode = durchgefallen ? 1 : 0; }).catch((e) => { console.log(`::error::schleuse: ${fuersLog(String(e.message).replace(/[\r\n]+/g, ' '))}`); process.exitCode = 2; });
}
