// Ergebnis als JSON für --json. Innen heißen die Felder deutsch, nach außen gehen nur englische Namen.

/** Woher eine Einstellung kommt. */
export const HERKUNFT = { eingabe: 'input', datei: 'file', standard: 'default' };
const ART = { ausnahme: 'exception', 'regel-aus': 'rule-off' };

export function toJson(ergebnis) {
  const { befunde, unterdrueckt = [], konfig, meta = {} } = ergebnis;
  return {
    findings: befunde.map((b) => ({
      rule: b.regel, level: b.stufe, file: b.datei, line: b.zeile, excerpt: b.auszug, why: b.warum, source: b.quelle,
      ...(b.urspruenglich ? { originalLevel: b.urspruenglich } : {}),
      ...(b.unsauber ? { fileNameCleaned: true } : {}),
      ...(b.details ? { details: b.details } : {}),
    })),
    suppressed: unterdrueckt.map((u) => ({ rule: u.regel, level: u.stufe, file: u.datei, line: u.zeile, kind: ART[u.art], pattern: u.muster, reason: u.grund })),
    ...(konfig ? { config: { source: HERKUNFT[konfig.quelle], failOn: konfig.failOn, failOnFrom: HERKUNFT[konfig.failOnQuelle] } } : {}),
    meta: {
      target: meta.ziel, mode: meta.modus ?? null, files: meta.dateien, level: befunde.length ? meta.stufe : 'none', notes: meta.hinweise ?? [],
      ...(meta.headSha !== undefined ? { title: meta.titel, author: meta.autor, fromFork: meta.ausFork, headSha: meta.headSha } : {}),
      ...(meta.nichtAnwendbar ? { notApplicable: meta.nichtAnwendbar.map((r) => ({ rule: r.id, reason: r.grund })) } : {}),
    },
  };
}
