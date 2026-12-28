// Welche Regel-Kennungen es gibt, welche Familien, welche geschützt sind.
import { REGELN } from '../regeln/index.mjs';
import { MARKER, DATEINAMEN } from '../regeln/marker.mjs';

/** Alle konkreten Kennungen mit ihrer üblichen Stufe (Marker einzeln aufgelöst). */
export const REGEL_STUFEN = (() => {
  const m = new Map();
  for (const r of REGELN) if (!r.id.endsWith('/*')) m.set(r.id, r.stufe);
  for (const x of MARKER) m.set(`marker/${x.id}`, x.stufe || 'block');
  for (const x of DATEINAMEN) m.set(`marker/${x.id}`, 'block');
  return m;
})();

/**
 * Niedrigste und höchste Stufe, auf der eine Regel meldet (`min`/`max` nur, wo sie von der üblichen abweicht).
 * Daran misst sich, ob eine Konfiguration etwas lockert: Auch wer nur den strengsten Fall senkt, lockert.
 */
export const REGEL_SPANNE = new Map([...REGEL_STUFEN].map(([id, stufe]) => {
  const r = [...REGELN, ...DATEINAMEN.map((x) => ({ ...x, id: `marker/${x.id}` }))].find((x) => x.id === id);
  return [id, { min: r?.min ?? stufe, max: r?.max ?? stufe }];
}));

export const REGEL_IDS = [...REGEL_STUFEN.keys()];
export const FAMILIEN = [...new Set(REGEL_IDS.map((id) => id.split('/')[0]))];

/**
 * Nicht abschaltbar: die Regeln mit der höchsten Trefferschärfe (fast nie ein Fehlalarm) und das Fail-closed-Signal.
 * Sie lassen sich nur per Ausnahme mit Grund für einen Pfad aussetzen, nie global senken.
 * Begründung steht in docs/CONFIGURATION.md (Threat model).
 */
const GESCHUETZT_FEST = ['appended/padding', 'appended/global-tag', 'disguise/magic-bytes', 'autostart/vscode-task', 'project/workflow-pwn-request', 'check/incomplete'];
export const GESCHUETZT = new Set([
  ...GESCHUETZT_FEST,
  ...REGEL_IDS.filter((id) => id.startsWith('marker/') && REGEL_STUFEN.get(id) === 'block'),
]);

export const familieVon = (id) => String(id).split('/')[0];
