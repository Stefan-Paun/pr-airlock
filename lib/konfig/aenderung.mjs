// Schutz gegen Selbst-Abschaltung: vergleicht die Konfiguration des Basis-Stands mit der, die der PR mitbringt,
// und beschreibt jede Lockerung. Die PR-Fassung wirkt nie; sie wird nur gelesen, um den Diff zu zeigen.
import { ladeKonfig, fehlerText, RANG, STANDARD_SCHWELLEN } from './schema.mjs';
import { REGEL_SPANNE, GESCHUETZT, familieVon } from './regelliste.mjs';
import { befund, STUFEN } from '../befund.mjs';

export const KONFIG_DATEI = '.schleuse.json';

const hoeher = (a, b) => (RANG[a] >= RANG[b] ? a : b);

/** Zwischen welchen Stufen eine Regel unter dieser Konfiguration meldet. Eine gesetzte Stufe gilt für alle ihre Befunde; geschützte Regeln hebt eine Familie nur an. */
function spanne(konfig, id) {
  const genau = konfig?.regeln?.[id];
  const wert = genau ?? konfig?.regeln?.[`${familieVon(id)}/*`];
  const std = REGEL_SPANNE.get(id);
  if (!wert) return std;
  return !genau && GESCHUETZT.has(id) ? { min: hoeher(std.min, wert), max: hoeher(std.max, wert) } : { min: wert, max: wert };
}

/** Liste lesbarer Lockerungen von `basis` zu `kopf` (beide geprüfte Konfigurationen oder null = Standard). */
export function lockerungen(basis, kopf) {
  const out = [];
  for (const id of REGEL_SPANNE.keys()) {
    const a = spanne(basis, id); const b = spanne(kopf, id);
    const ende = ['max', 'min'].find((e) => RANG[b[e]] < RANG[a[e]]);
    if (ende) out.push(`Rule ${id}: ${a[ende]} → ${b[ende]}`);
  }
  for (const [k, std] of Object.entries(STANDARD_SCHWELLEN)) {
    const a = basis?.schwellen?.[k] ?? std; const b = kopf?.schwellen?.[k] ?? std;
    if (b > a) out.push(`Threshold ${k}: ${a} → ${b} (higher = fewer findings)`);
  }
  const fa = basis?.failOn ?? 'block'; const fb = kopf?.failOn ?? 'block';
  if (STUFEN.indexOf(fb) > STUFEN.indexOf(fa)) out.push(`failOn: ${fa} → ${fb} (the run fails later)`);
  // Zuletzt, weil es bis zu 200 sein können: Davor soll nichts untergehen.
  const bekannt = new Set((basis?.ausnahmen ?? []).map((x) => `${x.pfad}\u0000${x.regel}`));
  for (const x of kopf?.ausnahmen ?? []) if (!bekannt.has(`${x.pfad}\u0000${x.regel}`)) out.push(`New exception: ${x.pfad} for ${x.regel ?? 'every rule that can be turned off'}, reason "${x.grund}"`);
  return out;
}

/**
 * Befund für einen PR, der .schleuse.json anfasst. `basisKonfig`: geprüfte Konfiguration des Basis-Stands oder null.
 * `kopfText`: Inhalt der PR-Fassung (null bei Löschung oder wenn nicht ladbar).
 * Immer Stufe block; die Änderung wirkt für diesen Lauf nicht.
 */
export function aenderungsBefund({ basisKonfig, kopfText, geloescht = false, datei = KONFIG_DATEI }) {
  const details = [];
  let was;
  if (geloescht) {
    was = 'The PR deletes the configuration file.';
    details.push(...lockerungen(basisKonfig, null));
  } else if (kopfText == null) {
    was = 'The PR changes the configuration file; its content could not be read, so what it loosens is unknown.';
  } else {
    const r = ladeKonfig(kopfText);
    if (r.konfig) {
      was = basisKonfig ? 'The PR changes the configuration file.' : 'The PR adds a configuration file.';
      details.push(...lockerungen(basisKonfig, r.konfig));
    } else {
      was = 'The PR changes the configuration file, and the new version is invalid.';
      details.push(...r.fehler.slice(0, 5).map(fehlerText));
    }
  }
  if (!details.length) details.push(!geloescht && kopfText == null ? 'Not compared: the new content could not be read.' : 'Nothing loosened (only stricter or unchanged).');
  return befund({
    regel: 'config/changed', stufe: 'block', datei, details, maxDetails: Infinity, // ganz: Die Liste ist das, was der Maintainer prüft
    warum: `${was} The configuration is read only from the base branch; this change has no effect on this run. A maintainer has to review it and merge it separately.`,
    quelle: 'Protection against a PR turning off its own check',
  });
}

/** Befund, wenn die Konfiguration des Basis-Stands selbst kaputt oder nicht lesbar ist: Standard gilt, die Prüfung bleibt streng. */
export function ungueltigBefund(grund, fehlerListe = []) {
  return befund({
    regel: 'config/invalid', stufe: 'block', datei: KONFIG_DATEI, details: fehlerListe.slice(0, 10).map(fehlerText),
    warum: `The configuration in the base version cannot be used (${grund}). The defaults apply.`,
    quelle: 'Fail closed: a broken configuration turns nothing off',
  });
}
