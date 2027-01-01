import { REGELN } from '../regeln/index.mjs';
import { saeubere } from '../diff.mjs';
import { VERSION } from '../version.mjs';
import { LEVEL, alsUri, regelFelder, fingerabdruecke } from './sarif-felder.mjs';

const beschreibung = (id) => REGELN.find((r) => r.id === id)?.text || (id.startsWith('config/') ? 'Protects the configuration .schleuse.json (only the base version counts)' : '') || (id.startsWith('marker/') ? REGELN.find((r) => r.id === 'marker/*').text : id);

export function toSarif(ergebnis, { version = VERSION } = {}) {
  const unterdrueckt = ergebnis.unterdrueckt || [];
  const regelIds = [...new Set([...REGELN, ...[...ergebnis.befunde, ...unterdrueckt].map((b) => ({ id: b.regel }))].map((r) => r.id))];
  const abdruck = fingerabdruecke();
  const gemeinsam = (b) => ({
    ruleId: b.regel,
    ruleIndex: regelIds.indexOf(b.regel),
    level: LEVEL[b.stufe],
    locations: [{ physicalLocation: { artifactLocation: { uri: alsUri(b.datei) }, ...(b.zeile ? { region: { startLine: b.zeile } } : {}) } }],
    ...abdruck(b),
  });
  const results = ergebnis.befunde.map((b) => ({
    ...gemeinsam(b),
    message: { text: saeubere(`${b.warum}${b.auszug ? ' › ' + b.auszug : ''}${b.details?.length ? ' · ' + b.details.join(' · ') : ''}`) },
  }));
  // Unterdrücktes bleibt sichtbar: SARIF kennt dafür `suppressions`.
  for (const u of unterdrueckt) {
    results.push({
      ...gemeinsam(u), message: { text: saeubere(`suppressed because: ${u.grund}`) },
      suppressions: [{ kind: 'external', justification: saeubere(u.grund) }],
    });
  }
  const rules = regelIds.map((id) => ({ id, shortDescription: { text: beschreibung(id) }, ...regelFelder(id) }));
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{ tool: { driver: { name: 'schleuse', version, informationUri: 'https://github.com/Stefan-Paun/pr-airlock', rules } }, results }],
  };
}
