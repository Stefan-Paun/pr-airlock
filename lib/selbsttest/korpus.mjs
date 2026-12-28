// Korpus für den Selbsttest: ein Ordner je Fall unter korpus/boese/ und korpus/gut/, darin fall.json und die Diffs.
// Die Fälle sind Daten: sie werden nur gelesen, zerlegt und durch die Regeln geschickt, nie ausgeführt.
import { readdir, readFile, lstat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STUFEN } from '../befund.mjs';
import { alsHinzugefuegt } from '../pruefung.mjs';
import { BINAER_ENDUNGEN } from '../regeln/index.mjs';
import { endung } from '../diff.mjs';
import { rueckwaerts } from '../lieferkette/leser.mjs';

export const REPO_WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const KORPUS_STANDARD = path.join(REPO_WURZEL, 'korpus');
export const FIXTURES = path.join(REPO_WURZEL, 'test', 'fixtures');
export const ARTEN = ['boese', 'gut'];
const BEKANNT_ARTEN = ['fehlalarm', 'luecke', 'stufe'];
const STATUS = ['added', 'modified', 'renamed', 'removed'];
const KENNUNG = /^[a-z0-9][a-z0-9-]{1,60}$/;
const MAX_DATEI = 1024 * 1024; // ein Korpus-Fixture ist klein; alles darüber ist ein Versehen

const fehler = (wo, was) => new Error(`Corpus ${wo}: ${was}`);

// Nur einfache Dateinamen im Fall-Ordner bzw. in test/fixtures, kein Weg nach außen.
function sichererName(wo, name) {
  if (typeof name !== 'string' || !/^[\w.-]{1,120}$/.test(name) || name.startsWith('.')) throw fehler(wo, `invalid file name ${JSON.stringify(name)}`);
  return name;
}

async function liesKlein(wo, datei) {
  const info = await lstat(datei).catch(() => null);
  if (!info || !info.isFile()) throw fehler(wo, `${path.basename(datei)} is missing or not a regular file`);
  if (info.size > MAX_DATEI) throw fehler(wo, `${path.basename(datei)} is larger than 1 MB`);
  return readFile(datei);
}

function pruefeErwartung(wo, e) {
  if (!e || typeof e.regel !== 'string' || !/^[a-z-]+\/[\w-]+$/.test(e.regel)) throw fehler(wo, `erwartet: invalid rule ${JSON.stringify(e?.regel)}`);
  if (e.stufe !== undefined && !STUFEN.includes(e.stufe)) throw fehler(wo, `erwartet: invalid level ${JSON.stringify(e.stufe)}`);
  return { regel: e.regel, ...(e.stufe ? { stufe: e.stufe } : {}) };
}

function pruefeBekannt(wo, b) {
  if (!b || !BEKANNT_ARTEN.includes(b.art)) throw fehler(wo, `bekannt.art must be ${BEKANNT_ARTEN.join('|')}`);
  if (typeof b.regel !== 'string' || !/^[a-z-]+\/[\w-]+$/.test(b.regel)) throw fehler(wo, `bekannt: invalid rule ${JSON.stringify(b.regel)}`);
  if (typeof b.grund !== 'string' || b.grund.trim().length < 10) throw fehler(wo, 'bekannt.grund is missing or too short');
  // Ein bekannter Fehlalarm nennt seine Stufe: steigt er von warn auf block, ist das eine neue Abweichung.
  if (b.art === 'fehlalarm' && !['warn', 'block'].includes(b.stufe)) throw fehler(wo, 'bekannt.stufe (warn|block) is missing for a false alarm');
  return { art: b.art, regel: b.regel, grund: b.grund.trim(), ...(b.art === 'fehlalarm' ? { stufe: b.stufe } : {}) };
}

/** Eine Datei des Falls → Eintrag im Format der GitHub-API plus `_bytes` (Blob-Inhalt, falls vorhanden) und `_texte` (für die Hygiene). */
async function ladeDatei(wo, ordner, d) {
  if (!d || typeof d.pfad !== 'string' || !d.pfad || d.pfad.length > 300 || /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(d.pfad)) throw fehler(wo, 'file without a valid pfad (no control characters)');
  const status = d.status ?? 'modified';
  if (!STATUS.includes(status)) throw fehler(wo, `invalid status ${JSON.stringify(status)}`);
  const quellen = ['diff', 'inhalt', 'fixture', 'hex', 'ohneInhalt'].filter((k) => d[k] !== undefined);
  if (quellen.length !== 1) throw fehler(wo, `${JSON.stringify(d.pfad)}: give exactly one of diff, inhalt, fixture, hex, ohneInhalt`);
  const basis = { filename: d.pfad, status, sha: null, ...(d.previous_filename ? { previous_filename: String(d.previous_filename) } : {}) };

  if (d.diff !== undefined) {
    const patch = (await liesKlein(wo, path.join(ordner, sichererName(wo, d.diff)))).toString('utf8').replace(/\n$/, '');
    const zeilen = patch.split('\n');
    const additions = zeilen.filter((z) => z.startsWith('+')).length;
    const deletions = zeilen.filter((z) => z.startsWith('-')).length;
    if (!/^@@ -\d+/.test(zeilen[0] || '')) throw fehler(wo, `${d.diff} does not start with an @@ header`);
    if (d.kopf === undefined) return { ...basis, additions, deletions, patch, _texte: [patch] };
    // `kopf`: ganzer Inhalt nach der Änderung, für Regeln, die mehr als den Diff lesen. Er muss zum Diff passen.
    const kopf = await liesKlein(wo, path.join(ordner, sichererName(wo, d.kopf)));
    if (rueckwaerts(kopf.toString('utf8'), patch) === null) throw fehler(wo, `${d.kopf} does not match ${d.diff}`);
    return { ...basis, sha: 'korpus', additions, deletions, patch, _bytes: kopf, _texte: [patch, kopf.toString('utf8')] };
  }
  if (d.ohneInhalt !== undefined) {
    // GitHub hat keinen Patch geliefert und der Blob ist nicht ladbar (fail-closed-Fall).
    for (const k of ['additions', 'changes']) if (d[k] !== undefined && !(Number.isInteger(d[k]) && d[k] >= 0)) throw fehler(wo, `${k} must be a whole number ≥ 0`);
    const additions = d.additions ?? 0;
    return { ...basis, additions, deletions: 0, changes: d.changes ?? additions, _texte: [] };
  }
  let bytes;
  if (d.hex !== undefined) {
    if (typeof d.hex !== 'string' || !/^(?:[0-9a-f]{2})+$/i.test(d.hex)) throw fehler(wo, `${JSON.stringify(d.pfad)}: hex is not a hex string`);
    bytes = Buffer.from(d.hex, 'hex');
  } else if (d.fixture !== undefined) {
    bytes = await liesKlein(wo, path.join(FIXTURES, sichererName(wo, d.fixture)));
  } else {
    bytes = await liesKlein(wo, path.join(ordner, sichererName(wo, d.inhalt)));
  }
  const text = bytes.toString('utf8');
  // Umbenannt mit `inhalt`: Der PR ändert nur den Namen. Einen Diff gibt es nicht, den Inhalt liefert erst der Blob.
  if (status === 'renamed' && d.inhalt !== undefined) return { ...basis, sha: 'korpus', additions: 0, deletions: 0, changes: 0, _bytes: bytes, _texte: [text] };
  const binaer = BINAER_ENDUNGEN.has(endung(d.pfad)) || bytes.subarray(0, 512).includes(0);
  if (binaer) return { ...basis, additions: 0, deletions: 0, _bytes: bytes, _texte: [text] };
  return { ...alsHinzugefuegt(d.pfad, bytes), ...basis, _bytes: bytes, _texte: [text] };
}

/** Liest und prüft einen Fall-Ordner. Wirft bei jedem Formfehler, damit ein kaputter Fall nie still wegfällt. */
export async function ladeFall(ordner, art) {
  const kennung = path.basename(ordner);
  const wo = `${art}/${kennung}`;
  if (!KENNUNG.test(kennung)) throw fehler(wo, 'folder name is not a valid id (a-z, 0-9, -)');
  const rohText = (await liesKlein(wo, path.join(ordner, 'fall.json'))).toString('utf8');
  let roh;
  try { roh = JSON.parse(rohText); } catch (e) { throw fehler(wo, `fall.json is not JSON: ${e.message}`); }
  if (roh.kennung !== kennung) throw fehler(wo, `kennung ${JSON.stringify(roh.kennung)} does not match the folder`);
  if (roh.art !== art) throw fehler(wo, `art ${JSON.stringify(roh.art)} does not match the folder ${art}/`);
  if (typeof roh.warum !== 'string' || roh.warum.trim().length < 10) throw fehler(wo, 'warum is missing or too short');
  if (!Array.isArray(roh.erwartet ?? []) || !Array.isArray(roh.bekannt ?? [])) throw fehler(wo, 'erwartet and bekannt must be lists');
  const erwartet = (roh.erwartet ?? []).map((e) => pruefeErwartung(wo, e));
  if (art === 'boese' && !erwartet.length) throw fehler(wo, 'a bad case needs at least one expected rule');
  if (art === 'gut' && erwartet.length) throw fehler(wo, 'a good case expects no rule');
  if (new Set(erwartet.map((e) => e.regel)).size !== erwartet.length) throw fehler(wo, 'a rule is listed twice in erwartet');
  const bekannt = (roh.bekannt ?? []).map((b) => pruefeBekannt(wo, b));
  if (!Array.isArray(roh.dateien) || !roh.dateien.length) throw fehler(wo, 'dateien is missing');
  const dateien = [];
  for (const d of roh.dateien) dateien.push(await ladeDatei(wo, ordner, d));
  const kontext = { ausFork: roh.kontext?.ausFork === true };
  return { kennung, art, warum: roh.warum.trim(), erwartet, bekannt, kontext, dateien, _texte: [rohText, ...dateien.flatMap((d) => d._texte)] };
}

// Legen Finder und Explorer von selbst in Ordnern an, die man dort öffnet. Alles andere Fremde bleibt ein Fehler.
const VOM_SYSTEM = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

/** Alle Fälle eines Korpus-Ordners, sortiert nach Art und Kennung (stabile Reihenfolge für reproduzierbare Berichte). */
export async function ladeKorpus(wurzel = KORPUS_STANDARD) {
  const faelle = [];
  for (const art of ARTEN) {
    const ordner = path.join(wurzel, art);
    let namen;
    try { namen = await readdir(ordner, { withFileTypes: true }); } catch (e) {
      if (e.code === 'ENOENT') continue;
      throw fehler(art, e.message);
    }
    namen = namen.filter((x) => !(x.isFile() && VOM_SYSTEM.has(x.name)));
    const fremd = namen.find((x) => !x.isDirectory());
    if (fremd) throw fehler(art, `${JSON.stringify(fremd.name)} is not a case folder (files and symlinks are not allowed here)`);
    for (const n of namen.map((x) => x.name).sort()) faelle.push(await ladeFall(path.join(ordner, n), art));
  }
  if (!faelle.length) throw new Error(`Corpus ${wurzel}: no cases found`);
  const doppelt = faelle.map((f) => f.kennung).find((k, i, alle) => alle.indexOf(k) !== i);
  if (doppelt) throw fehler(doppelt, 'the same id exists in boese/ and gut/');
  return faelle;
}
