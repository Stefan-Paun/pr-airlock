// Patch-Text (unified diff aus der GitHub-API) → hinzugefügte und entfernte Zeilen mit Zeilennummern.
// Reine Funktion, keine Annahmen über den Inhalt: Fremdtext wird nur zerlegt, nie ausgewertet.

export function parsePatch(patch = '') {
  const added = [];
  const removed = [];
  let neu = 0;
  let alt = 0;
  for (const roh of String(patch).split('\n')) {
    const kopf = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(roh);
    if (kopf) { alt = Number(kopf[1]); neu = Number(kopf[2]); continue; }
    if (roh.startsWith('+')) { added.push({ zeile: neu++, text: roh.slice(1) }); continue; }
    if (roh.startsWith('-')) { removed.push({ zeile: alt++, text: roh.slice(1) }); continue; }
    if (roh.startsWith('\\')) continue; // "\ No newline at end of file"
    neu++; alt++;
  }
  return { added, removed };
}

/** Der neue Stand, soweit der Diff ihn zeigt: je Abschnitt die Zeilen { zeile, text, neu }, mit den unveränderten dazwischen. */
export function neuerStand(patch = '') {
  const abschnitte = [];
  let zeile = 0;
  for (const roh of String(patch).split('\n')) {
    const kopf = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(roh);
    if (kopf) { zeile = Number(kopf[1]); abschnitte.push([]); continue; }
    if (roh.startsWith('-') || roh.startsWith('\\')) continue;
    abschnitte.at(-1)?.push({ zeile: zeile++, text: roh.slice(1), neu: roh.startsWith('+') });
  }
  return abschnitte;
}

export function endung(pfad = '') {
  const m = /\.([a-z0-9]+)$/i.exec(pfad);
  return m ? m[1].toLowerCase() : '';
}

export function dateiname(pfad = '') {
  return String(pfad).split('/').pop() || '';
}

// Steuerzeichen, ESC-Sequenzen und Bidi-Zeichen (drehen die Leserichtung um) raus, damit Fremdtext weder Terminal noch Markdown kapert.
export function saeubere(text = '') {
  return String(text)
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
}

// Dateinamen aus Git dürfen fast alles enthalten, auch Zeilenumbrüche. Für Log, Markdown und Workflow-Commands entschärfen.
export function saeuberePfad(pfad = '') {
  return saeubere(String(pfad).replace(/\r\n?|\n/g, '\u240a')).slice(0, 300);
}

export function auszug(text = '', max = 160) {
  const t = saeubere(text).replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}
