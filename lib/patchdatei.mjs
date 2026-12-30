// Ein Patch als Text (Ausgabe von `git diff` oder `git format-patch`) → dieselbe Form wie /pulls/{n}/files, dann dieselben Regeln.
// Nichts wird angewendet. Streng statt nachsichtig: Was nicht genau aufgeht, ist ein Fehler und nie „nichts gefunden“.
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { pruefeDateien } from './regeln/index.mjs';
import { abschluss } from './pruefung.mjs';
import { wirksameKonfig } from './konfig/anwenden.mjs';
import { aenderungsBefund, KONFIG_DATEI } from './konfig/aenderung.mjs';
import { parsePatch, auszug } from './diff.mjs';

export const PATCH_MAX = 50 * 1024 * 1024;
// Ein Abschnitt ohne Zeilen: Es gibt einen Diff, und er ist leer (nur Modus geändert, leere Datei). „Kein Diff“ hieße dagegen „nicht lesbar“.
const OHNE_ZEILEN = '@@ -0,0 +0,0 @@';
const LEERER_BLOB = ['e69de29bb2d1d6434b8b29ae775ad8c2e48c5391', '473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813'];
const NUR_NAME = new Set(['120000', '160000']); // Symlink, Submodule
export const MAX_ABSCHNITTE = 5000; // darüber meldet pruefeDateien „unvollständig“
const KOPFZEILE = /^(old mode|new mode|deleted file mode|new file mode|copy from|copy to|rename from|rename to|similarity index|dissimilarity index|index) (.+)$/s;
// Kopfzeilen außerhalb eines Kopfs: git zählt manche davon noch zum Abschnitt davor („rename old“ ist die alte Schreibweise von „rename from“).
const VERIRRT = /^(?:(?:old|new|deleted file|new file) mode |(?:copy|rename) (?:from|to|old|new) |(?:dis)?similarity index |index [0-9a-f]+\.\.|--- \S|\+\+\+ \S)/;

/** Ganzer Inhalt von `quelle` („-“ = Standardeingabe) als Bytes, höchstens `max`. */
export async function liesPatch(quelle, { stdin = process.stdin, max = PATCH_MAX } = {}) {
  const teile = []; let n = 0;
  const pruefeGroesse = (laenge) => { if (laenge > max) throw new Error(`The patch is larger than ${Math.round(max / 1048576)} MB. Nothing was checked; split it by commit.`); };
  try {
    for await (const t of quelle === '-' ? stdin : createReadStream(quelle)) { n += t.length; pruefeGroesse(n); teile.push(t); }
  } catch (e) {
    throw e.code ? new Error(`${quelle === '-' ? 'Standard input' : quelle} not readable: ${e.code}`) : e;
  }
  return Buffer.concat(teile);
}

/** Zeilenweise über einen großen Text, ohne ihn ganz zu zerlegen. */
function leser(text) {
  let pos = 0; let nr = 1;
  const ende = () => { const i = text.indexOf('\n', pos); return i < 0 ? text.length : i; };
  return {
    get pos() { return pos; },
    get nr() { return nr; },
    /** Aktuelle Zeile, null am Ende. */
    zeile: () => (pos >= text.length ? null : text.slice(pos, ende())),
    weiter() { pos = Math.min(text.length, ende() + 1); nr++; },
    text: (von) => text.slice(von, pos).replace(/\n$/, ''),
  };
}

const istBinaer = (z) => z.startsWith('Binary files ') && z.endsWith(' differ');
const ZEICHEN = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };

/** Name in der Anführungszeichen-Schreibweise von git am Anfang von `s` → { name, rest }, oder null. Oktalwerte sind Bytes in UTF-8. */
function zitiert(s) {
  const m = /^"((?:[^"\\]|\\(?:[abtnvfr"\\]|[0-3][0-7]{2}))*)"/.exec(s);
  if (!m) return null;
  const teile = m[1].split(/(\\(?:[0-7]{3}|.))/s).map((t) => (t[0] !== '\\' ? Buffer.from(t) : Buffer.from([ZEICHEN[t[1]] ?? parseInt(t.slice(1), 8)])));
  return { name: Buffer.concat(teile).toString('utf8'), rest: s.slice(m[0].length) };
}

/** Zerlegt einen Patch in { dateien, ungelesen, hinweise }. Wirft einen Fehler mit Zeilennummer, wenn etwas nicht aufgeht. */
export function zerlegePatch(bytes) {
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) throw new Error('The patch is saved as UTF-16 (older PowerShell does that with ">"). Save it with: git diff --output=<file>');
  const text = bytes.toString('utf8').replace(/^\ufeff/, '');
  if (!text.trim()) throw new Error('The patch is empty. Nothing was checked.');
  const l = leser(text);
  const fehler = (warum, nr = l.nr) => new Error(`Patch line ${nr}: ${warum} Nothing was checked.`);

  const name = (s, nr) => {
    if (s.startsWith('"')) {
      const z = zitiert(s);
      if (!z || z.rest) throw fehler('invalid quoted file name.', nr);
      return z.name;
    }
    if (/[\x00-\x1f\x7f]/.test(s)) throw fehler('a file name contains a control character. If the line endings of the patch were changed (CRLF), export it again.', nr);
    return s;
  };
  const ohnePraefix = (s, praefix, nr) => {
    if (!s.startsWith(praefix) || s.length <= praefix.length) throw fehler('file names must start with a/ and b/. Create the patch with: git -c diff.noprefix=false -c diff.mnemonicPrefix=false diff', nr);
    return s.slice(praefix.length);
  };
  /** git kürzt oder verweigert solche Pfade; die Regeln sähen einen anderen Namen als den, der entsteht. */
  const pruefePfad = (s, nr) => {
    if (s.includes('\0') || s.split('/').some((t) => t === '' || t === '.' || t === '..')) throw fehler('invalid file name: a NUL byte, "//", "." or ".." as a folder, or a slash at one end.', nr);
  };
  /** Die beiden Namen aus „diff --git a/… b/…“. Ohne Anführungszeichen ist die Grenze nur eindeutig, wenn beide gleich sind oder `um` sie nennt. */
  const kopfNamen = (s, um, nr) => {
    let a; let b;
    const vorn = s.startsWith('"') ? zitiert(s) : null;
    if (s.startsWith('"')) {
      if (!vorn?.rest.startsWith(' ')) throw fehler('invalid quoted file name.', nr);
      a = vorn.name; b = name(vorn.rest.slice(1), nr);
    } else if (s.endsWith('"') && s.includes(' "')) {
      a = name(s.slice(0, s.indexOf(' "')), nr); b = name(s.slice(s.indexOf(' "') + 1), nr);
    } else {
      name(s, nr);
      const grenze = um ? um.von.length + 2 : (s.length - 1) / 2;
      if (s[grenze] !== ' ') throw fehler('the two file names in the header do not fit together. Expected a/ and b/ in front of the same name.', nr);
      a = s.slice(0, grenze); b = s.slice(grenze + 1);
    }
    return { von: ohnePraefix(a, 'a/', nr), nach: ohnePraefix(b, 'b/', nr) };
  };

  /** Ein Hunk ab der aktuellen Zeile. Die Zahlen im Kopf müssen genau zu den Zeilen passen. */
  const hunk = (d) => {
    const start = l.nr;
    const m = /^@@ -\d{1,10}(?:,(\d{1,10}))? \+\d{1,10}(?:,(\d{1,10}))? @@/.exec(l.zeile());
    if (!m) throw fehler('invalid hunk header.');
    let alt = Number(m[1] ?? 1); let neu = Number(m[2] ?? 1);
    if (!alt && !neu) throw fehler('empty hunk.');
    l.weiter();
    while (alt > 0 || neu > 0) {
      const z = l.zeile();
      if (z === null) throw fehler(`the patch ends in the middle of the hunk that starts at line ${start}.`);
      if (z[0] === '+' && neu > 0) { neu--; d.additions++; } else if (z[0] === '-' && alt > 0) { alt--; d.deletions++; } else if ((z[0] === ' ' || z === '') && alt > 0 && neu > 0) { alt--; neu--; } else if (!z.startsWith('\\ ') || l.nr === start + 1) throw fehler(`this line does not fit the hunk that starts at line ${start}.`);
      l.weiter();
    }
    if (l.zeile()?.startsWith('\\ ')) l.weiter();
    const danach = l.zeile() ?? '';
    if (/^[+\- \\]/.test(danach) && !/^-- ?$/.test(danach)) throw fehler(`more lines than the hunk header at line ${start} announces.`);
  };

  /** „GIT binary patch“: zwei Blöcke (vorwärts, rückwärts), jeder endet mit einer Leerzeile. */
  const binaerBlock = () => {
    for (let i = 0; i < 2; i++) {
      if (!/^(?:literal|delta) \d+$/.test(l.zeile() ?? '')) throw fehler('the patch ends in the middle of a binary section, or the section is damaged.');
      do l.weiter(); while (/^[A-Za-z][!-~]+$/.test(l.zeile() ?? ''));
      if (l.zeile() !== '') throw fehler('the patch ends in the middle of a binary section, or the section is damaged.');
      l.weiter();
    }
  };

  const abschnitt = () => {
    const start = l.nr;
    const kopf = l.zeile().slice('diff --git '.length);
    if (kopf.endsWith('\r')) throw fehler('the line endings of the patch were changed (CRLF). Export it again.');
    const k = {}; // erweiterte Kopfzeilen
    for (l.weiter(); ; l.weiter()) {
      const m = KOPFZEILE.exec(l.zeile() ?? '');
      if (!m) break;
      if (m[1] in k) throw fehler(`"${m[1]}" is listed twice in one file header.`);
      if (/mode$/.test(m[1]) && !/^\d{6}$/.test(m[2])) throw fehler('invalid file mode.');
      k[m[1]] = m[2];
    }
    const art = ['rename', 'copy'].find((x) => `${x} from` in k || `${x} to` in k);
    const um = art && { von: name(k[`${art} from`] ?? '', start), nach: name(k[`${art} to`] ?? '', start) };
    if (um && !(um.von && um.nach)) throw fehler('the file header is cut off.', start);
    const n = kopfNamen(kopf, um, start);
    pruefePfad(n.von, start); pruefePfad(n.nach, start);
    if (um ? n.von !== um.von || n.nach !== um.nach : n.von !== n.nach) throw fehler('the file names in the header contradict each other.', start);
    const status = 'new file mode' in k ? 'added' : 'deleted file mode' in k ? 'removed' : art === 'rename' ? 'renamed' : art === 'copy' ? 'copied' : 'modified';
    const index = /^([0-9a-f]+)\.\.([0-9a-f]+)(?: (\d{6}))?$/.exec(k.index ?? '');
    if ('index' in k && !index) throw fehler('invalid index line.', start);
    // git nimmt bei mehreren Angaben die letzte. Es schreibt selbst nie zwei, also wird nicht geraten.
    const arten = ['new file mode', 'deleted file mode', 'rename from', 'copy from'].filter((x) => x in k).length;
    const wechsel = 'old mode' in k || 'new mode' in k;
    const fest = 'new file mode' in k || 'deleted file mode' in k;
    if (arten > 1 || (wechsel && (fest || !('old mode' in k && 'new mode' in k))) || (index?.[3] && (wechsel || fest))) throw fehler('the modes in the file header contradict each other, or it is cut off.', start);
    const d = { filename: n.nach, status, additions: 0, deletions: 0, sha: index?.[2] ?? 'unknown' };
    if (um) d.previous_filename = um.von;

    if (l.zeile()?.startsWith('--- ')) {
      const seite = (vorsatz, praefix, soll, fehlt) => {
        const z = l.zeile() ?? '';
        if (!z.startsWith(vorsatz)) throw fehler('the file header is cut off.');
        const roh = z.slice(vorsatz.length).replace(/\t$/, ''); // git hängt an Namen mit Leerzeichen einen Tab
        const ist = roh === '/dev/null' ? null : ohnePraefix(name(roh), praefix, l.nr);
        if (ist !== (fehlt ? null : soll)) throw fehler('the file names in the header contradict each other.');
        l.weiter();
      };
      seite('--- ', 'a/', n.von, status === 'added');
      seite('+++ ', 'b/', n.nach, status === 'removed');
      if (!l.zeile()?.startsWith('@@ ')) throw fehler('the file header is followed by no hunk, the patch is cut off.');
      const von = l.pos;
      while (l.zeile()?.startsWith('@@ ')) hunk(d);
      d.patch = l.text(von);
      d.changes = d.additions + d.deletions;
      // Leere Kontextzeilen ohne Leerzeichen (diff.suppressBlankEmpty) in die übliche Form
      d.patch = d.patch.replace(/\n(?=\n|$)/g, '\n ');
      if (d.patch.includes('\0')) { delete d.patch; Object.assign(d, { additions: 0, deletions: 0, changes: 1 }); } // Text mit NUL-Byte gilt wie bei git als binär
    } else if (istBinaer(l.zeile() ?? '')) {
      l.weiter(); d.changes = 1; // Inhalt geändert, aber ohne Zeilenzahl
    } else if (l.zeile() === 'GIT binary patch') {
      l.weiter(); binaerBlock(); d.changes = 1;
    } else {
      // Kein Inhalt. In Ordnung nur, wenn der Kopf selbst sagt, dass es keinen gibt.
      const leer = (sha) => sha?.length >= 4 && LEERER_BLOB.some((x) => x.startsWith(sha));
      const nurKopf = status === 'added' ? leer(index?.[2]) : status === 'removed' ? leer(index?.[1])
        : um ? !index && k['similarity index'] === '100%' : !index && 'old mode' in k && 'new mode' in k;
      if (!nurKopf) throw fehler('the header of this file is not followed by its content, the patch is cut off or was made with -D or --ignore-blank-lines.', start);
      if (!um) { d.patch = OHNE_ZEILEN; LEER.add(d); }
      d.changes = 0;
    }
    const modus = k['new file mode'] ?? k['new mode'] ?? index?.[3];
    const nurName = status !== 'removed' && NUR_NAME.has(modus);
    if (nurName && d.additions > 1) throw fehler('a symlink or submodule with more than one line of content.', start);
    return { d, nurName };
  };

  const dateien = []; const ungelesen = []; const hinweise = [];
  let uebersicht = null; // { soll, ist, nr }: So viele Dateien nennt die Übersicht vor dem Diff
  let trenner = false; // „---“ gesehen, danach steht die Übersicht
  let nachDiff = false; // in dieser Mail kam schon ein Abschnitt
  let mail = null; // { nr, diffs, teil, signatur }: aktuelle Mail; teil aus „[PATCH teil/von]“
  let mails = 0; let abschnitte = 0; let ohneDiff = 0;
  const pruefeUebersicht = () => {
    if (uebersicht && uebersicht.ist < uebersicht.soll) throw fehler(`the overview announces ${uebersicht.soll} file${uebersicht.soll === 1 ? '' : 's'}, but only ${uebersicht.ist} follow${uebersicht.ist === 1 ? 's' : ''}. The patch is cut off.`, uebersicht.nr);
  };
  /** Ende einer Mail oder eines Commits. */
  const schliesse = () => {
    pruefeUebersicht();
    // git schreibt für leere Commits eine Mail ohne „---“ und mit Signatur. Fehlt die Signatur am Ende der Eingabe, kann sie abgeschnitten sein.
    if (mail && !mail.diffs && mail.teil !== 0) {
      if (trenner || (l.zeile() === null && !mail.signatur)) throw fehler('this mail contains no diff. It is cut off, or not a patch.', mail.nr);
      ohneDiff++;
    }
    uebersicht = null; trenner = false; nachDiff = false;
  };
  let letzte = null; // letzte nummerierte Mail
  /** Hört eine Reihe vor ihrer letzten Mail auf? Eine einzelne Mail daraus ist üblich, mehrere ohne Schluss sind abgeschnitten. */
  const reihe = (teil) => {
    if (!letzte || letzte.teil >= letzte.von || teil === letzte.teil + 1) return;
    const was = `patch ${letzte.teil} of ${letzte.von}`;
    if (mails > 1) throw fehler(`the series ends with ${was}, the rest is missing.`);
    hinweise.push(`This is only ${was}; the others are not in the input and were not checked.`);
  };
  const ZUSATZ = /^\s*content-(transfer-encoding|type)\s*:(.*)$/is;
  /** Dekodiert git diese Mail erst, stünde im Klartext etwas anderes, als hier gelesen wird. Gilt an jeder Stelle, auch in Teilen einer Mail. */
  const pruefeKodierung = (z) => {
    const m = ZUSATZ.exec(z);
    if (!m) return false;
    const nr = l.nr;
    let wert = m[2];
    for (l.weiter(); /^[ \t]/.test(l.zeile() ?? ''); l.weiter()) wert += ' ' + l.zeile(); // umgebrochener Kopf
    wert = wert.trim().toLowerCase();
    if (wert.length > 1000) throw fehler('this mail header is too long.', nr);
    const zeichensatz = /charset([^=]*)=\s*"?([^\s;"]*)/.exec(wert);
    const klar = m[1].toLowerCase() === 'type' ? !wert.includes('flowed') && (!wert.includes('charset') || (zeichensatz?.[1].trim() === '' && ['utf-8', 'us-ascii'].includes(zeichensatz[2])))
      : ['7bit', '8bit', 'binary'].includes(wert);
    // git nimmt die Trennzeilen heraus und fügt zusammen, was dazwischen stand.
    if (wert.includes('multipart') || wert.includes('boundary')) throw fehler('this mail has several parts (--attach, --inline). Export the patch without these options.', nr);
    if (!klar) throw fehler('this mail is encoded (base64, quoted-printable, format=flowed, or a character set other than UTF-8). Save the decoded patch.', nr);
    return true;
  };
  // Eine einzeln gespeicherte Mail hat keine „From <sha>“-Zeile und beginnt gleich mit dem Kopf.
  if (/^\s*[!-9;-~]{1,100}:/.test(text)) { mail = { nr: 1, diffs: 0, teil: null }; mails = 1; }
  for (let z = l.zeile(); z !== null; z = l.zeile()) {
    if (z.startsWith('diff --git ')) {
      const { d, nurName } = abschnitt();
      if (nurName) ungelesen.push({ filename: d.filename }); else dateien.push(d);
      if (uebersicht) uebersicht.ist++;
      if (mail) mail.diffs++;
      nachDiff = true; abschnitte++;
      continue;
    }
    if (pruefeKodierung(z)) continue;
    // Alles andere ist Mail-Kopf, Commit-Text oder Übersicht. Was wie ein Diff in anderer Form aussieht, darf nicht still durchfallen.
    if (/^(?:diff --(?:cc|combined) |@@@+ -)/.test(z)) throw fehler('this is the combined diff of a merge commit. Export the commits one by one, or use: git diff <base> <head>.');
    if (/^@@ -\d/.test(z) || z === 'GIT binary patch' || istBinaer(z)) throw fehler('a change without a file header of the git format ("diff --git").');
    if (nachDiff && VERIRRT.test(z)) throw fehler('a header line outside a file header.');
    if (/^\*{15}/.test(z)) throw fehler('this is a context diff, not the git format.');
    // Der Zeiger eines Submoduls bei --submodule=log. Namen sind höchstens 4096 Zeichen lang.
    const sub = z.length < 5000 && /^Submodule (.+) [0-9a-f]{7,64}\.{2,3}[0-9a-f]{7,64}(?: \([^()]*\))?:?$/s.exec(z);
    if (sub) { ungelesen.push({ filename: sub[1] }); if (uebersicht) uebersicht.ist++; }
    const start = /^From [0-9a-f]{40,64}\b/.test(z) || /^From \S.*\d:\d\d.* \d{4}\r?$/s.test(z.slice(0, 1000));
    if (start || (!mail && /^commit [0-9a-f]{40,64}\b/.test(z))) { // in einer Mail ist „commit <sha>“ nur Text
      schliesse();
      mail = start ? { nr: l.nr, diffs: 0, teil: null } : null;
      if (start) mails++;
    }
    const betreff = mail && mail.teil === null && /^Subject: *\[[^\]]*?\b(\d{1,6})\/(\d{1,6})\]/i.exec(z.slice(0, 1000));
    if (betreff) {
      mail.teil = Number(betreff[1]);
      reihe(mail.teil);
      if (!letzte && mail.teil > 1) hinweise.push(`The input starts with patch ${mail.teil} of ${Number(betreff[2])}; the ones before it were not checked.`);
      letzte = { teil: mail.teil, von: Number(betreff[2]) };
    }
    if (z === '---') trenner = true;
    if (z === '-- ' && mail) mail.signatur = true;
    const zahl = trenner && /^ (\d+) files? changed(?:, \d+ (?:insertion|deletion)s?\([+-]\)){0,2}$/.exec(z);
    // Die letzte Übersicht vor dem Diff gilt; eine frühere ist ein Zitat in der Commit-Nachricht.
    if (zahl) { if (uebersicht?.ist) pruefeUebersicht(); uebersicht = { soll: Number(zahl[1]), ist: 0, nr: l.nr }; }
    l.weiter();
  }
  schliesse();
  reihe(null);
  if (ohneDiff) hinweise.push(`${ohneDiff} mail(s) without a diff (empty commit, or not a patch).`);
  if (!abschnitte) throw new Error('No git diff found in the input (no line starts with "diff --git"). Nothing was checked.');
  return { dateien, ungelesen, hinweise };
}

/** Dateien, von denen der Patch alles sagt, obwohl er keinen Inhalt zeigt. */
const LEER = new WeakSet();

/** Der ganze Inhalt, soweit ihn der Patch zeigt: leere und neue Dateien. Sonst ein Fehler, daraus wird `check/incomplete`. */
function inhalt(d) {
  if (LEER.has(d)) return Buffer.alloc(0);
  if (d.status !== 'added' || !d.patch) throw new Error('a patch shows only the changed lines, not the whole file. Read this by hand, or check the branch with "schleuse diff"');
  const text = parsePatch(d.patch).added.map((a) => a.text).join('\n');
  return Buffer.from(/\n\\ [^\n]*$/.test(d.patch) ? text : text + '\n');
}

/**
 * Prüft einen Patch. Die Herkunft gilt als fremd. Es gibt keinen Basis-Stand, also gilt die Standard-Konfiguration.
 * Ändern mehrere Commits dieselbe Datei, steht sie mehrfach in der Liste, und jeder Abschnitt wird für sich geprüft.
 */
export async function pruefePatch(bytes, { name = null, eingaben = {} } = {}) {
  const { dateien: alle, ungelesen, hinweise: ausPatch } = zerlegePatch(bytes);
  const dateien = alle.slice(0, MAX_ABSCHNITTE);
  const konfigBefunde = [];
  const anKonfig = [...alle, ...ungelesen].filter((d) => (d.filename === KONFIG_DATEI || d.previous_filename === KONFIG_DATEI) && !(LEER.has(d) && d.status === 'modified')); // nur der Modus: Inhalt gleich
  if (anKonfig.length) {
    const [d] = anKonfig;
    const eine = anKonfig.length === 1; // mehrere: Der Endstand steht nicht im Patch
    let kopfText = null;
    if (eine) { try { kopfText = inhalt(d).toString('utf8'); } catch { kopfText = null; } }
    konfigBefunde.push(aenderungsBefund({ basisKonfig: null, kopfText, geloescht: eine && (d.status === 'removed' || (d.status === 'renamed' && d.filename !== KONFIG_DATEI)) }));
  }
  const { schwellen } = wirksameKonfig(null, eingaben);
  const ergebnis = await pruefeDateien(dateien, {
    ladeBytes: async (d, maxBytes) => inhalt(d).subarray(0, maxBytes),
    kontext: { ausFork: true, schwellen, ungelesen }, maxBlobs: Infinity, budget: Infinity, dateiLimit: MAX_ABSCHNITTE,
  });
  const hinweise = [...ausPatch, ...(ungelesen.length ? [`${ungelesen.length} symlink(s)/submodule(s) were not read (never followed).`] : []), ...ergebnis.hinweise];
  return abschluss({ ...ergebnis, hinweise }, {
    konfig: null, konfigBefunde, eingaben,
    meta: { ziel: name === null ? 'patch' : name === '-' ? 'patch from standard input' : `patch ${auszug(path.basename(name))}`, modus: 'patch', dateien: new Set(dateien.map((d) => d.filename)).size },
  });
}
