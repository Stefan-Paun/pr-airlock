// Dateien, bei denen der Diff allein nicht reicht: Ein PR kann eine Zeile in eine bestehende Datei setzen, und erst
// zusammen mit dem alten Teil wird daraus ein Angriff. Diese Dateien werden ganz gelesen und mit dem Stand vor dem PR verglichen.
import { rueckwaerts } from '../lieferkette/leser.mjs';
import { istTasksDatei } from './autostart.mjs';
import { istWorkflow, istAktiverWorkflow } from './projekt.mjs';
import { istAgentKonfig } from './agent.mjs';

export const GANZ_MAX = 1024 * 1024;

export const brauchtGanz = (pfad) => istTasksDatei(pfad) || istWorkflow(pfad) || istAgentKonfig(pfad);

/** Bytes → Text. VS Code liest auch UTF-16 mit BOM; als UTF-8 gelesen wäre so eine Datei für jede Regel unlesbar. */
export function alsText(bytes) {
  const b = Buffer.from(bytes);
  if (b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le');
  if (b[0] === 0xfe && b[1] === 0xff) return Buffer.from(b.subarray(2, b.length - (b.length % 2))).swap16().toString('utf16le');
  return b.toString('utf8').replace(/^\ufeff/, '');
}

/**
 * Stand vor dem PR, aus Kopf-Stand und Diff zurückgerechnet. null = es gab die Datei an dieser Stelle nicht, oder der
 * Diff passt nicht genau. Dann gilt alles im Kopf-Stand als neu.
 */
export function standVorher(datei, kopf) {
  if (datei.status === 'added' || datei.status === 'copied') return null;
  if (datei.previous_filename && datei.previous_filename !== datei.filename) {
    // Erst das Umbenennen macht die Datei wirksam, außer sie war schon vorher ein aktiver Workflow.
    if (!istAktiverWorkflow(datei.previous_filename) || !istAktiverWorkflow(datei.filename)) return null;
  }
  if (!datei.patch) return datei.status === 'renamed' && !datei.additions && !datei.deletions && !datei.changes ? kopf : null;
  return rueckwaerts(kopf, datei.patch);
}
