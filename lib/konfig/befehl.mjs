// `schleuse config check|show`: reine Funktionen, die Text in Ausgabe und Exit-Code verwandeln.
import { ladeKonfig, fehlerText } from './schema.mjs';
import { wirksameKonfig } from './anwenden.mjs';
import { HERKUNFT } from '../bericht/json.mjs';
import { GESCHUETZT } from './regelliste.mjs';

export function configPruefe(text, name = '.schleuse.json') {
  const r = ladeKonfig(text);
  if (!r.konfig) return { code: 1, stdout: '', stderr: [`${name}: ${r.fehler.length} error(s)`, ...r.fehler.map((f) => `  - ${fehlerText(f)}`)].join('\n') + '\n' };
  const z = [`${name}: valid (rules: ${Object.keys(r.konfig.regeln).length}, exceptions: ${r.konfig.ausnahmen.length}, thresholds: ${Object.keys(r.konfig.schwellen).length})`, ...r.hinweise.map((h) => `  ! ${h}`)];
  return { code: 0, stdout: z.join('\n') + '\n', stderr: '' };
}

/** Wirksame Konfiguration als JSON. `failOn` (block|warn|info) ist die Eingabe mit Vorrang. */
export function configZeige(text, { failOn = null, quelle = 'file' } = {}) {
  let konfig = null;
  if (text != null) {
    const r = ladeKonfig(text);
    if (!r.konfig) return { code: 1, stdout: '', stderr: [`Invalid configuration; the defaults would apply (plus a config/invalid finding):`, ...r.fehler.map((f) => `  - ${fehlerText(f)}`)].join('\n') + '\n' };
    konfig = r.konfig;
  }
  const w = wirksameKonfig(konfig, { failOn });
  const ausgabe = {
    source: konfig ? quelle : 'default (no file)',
    failOn: { level: w.failOn, from: HERKUNFT[w.failOnQuelle] },
    rules: { ...w.regeln },
    exceptions: w.ausnahmen.map((a) => ({ path: a.pfad, rule: a.regel, reason: a.grund })),
    thresholds: w.schwellen,
    protected: [...GESCHUETZT].sort(),
  };
  return { code: 0, stdout: JSON.stringify(ausgabe, null, 2) + '\n', stderr: '' };
}
