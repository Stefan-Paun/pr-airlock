// Berichte des Selbsttests: Text fürs Terminal, Markdown für docs/METRICS.md, JSON für Maschinen.
// Jede Quote steht mit Zähler und Nenner da, nie als nackte Prozentzahl.
import { saeubere } from '../diff.mjs';
import { ART_WORT } from './auswertung.mjs';

// Regeln, die der Korpus absichtlich nicht abdeckt, und warum.
export const OHNE_FALL = {
  'marker/polinrider-c2-host': 'needs a real host name; the corpus contains only example domains. Covered in test/regeln.test.mjs.',
  'marker/blockchain-dead-drop': 'needs the address of a real blockchain API host; the corpus contains only example domains.',
};

/** 57/58 → "98% (57/58)". Gerundet wird nie auf 0 % oder 100 %, solange das nicht stimmt. */
export function quoteText({ zaehler, nenner }) {
  if (!nenner) return 'n/a (0/0)';
  let p = Math.round((zaehler / nenner) * 100);
  if (zaehler > 0 && p === 0) p = 1;
  if (zaehler < nenner && p === 100) p = 99;
  return `${p}% (${zaehler}/${nenner})`;
}

const md = (s) => saeubere(String(s)).replace(/([\\`*_[\]|<>])/g, '\\$1');
const abwText = (a) => `${a.kennung} · ${ART_WORT[a.art]} · ${a.regel} · expected ${a.erwartet}, found ${a.gefunden ?? 'nothing'}`;

export function alsText(w, { filter = [] } = {}) {
  const g = w.gesamt;
  const z = [];
  z.push(`Schleuse self-test · ${g.boese} bad, ${g.gut} good cases${filter.length ? ` · rules: ${filter.join(', ')}` : ''}`);
  const breite = Math.max(5, ...w.regeln.map((r) => r.id.length));
  z.push(`  ${'Rule'.padEnd(breite)}  ${'Hits'.padEnd(16)}  False alarms`);
  for (const r of w.regeln) z.push(`  ${r.id.padEnd(breite)}  ${quoteText(r.trefferquote).padEnd(16)}  ${quoteText(r.fehlalarmquote)}`);
  z.push(`  ${'Total'.padEnd(breite)}  ${quoteText(g.trefferquote).padEnd(16)}  ${quoteText(g.guteMitAlarm)} good cases with a false alarm`);
  z.push(`  Bad cases fully detected: ${quoteText(g.boeseKomplett)}`);
  const offen = w.abweichungen.filter((a) => !a.bekannt);
  const bekannt = w.abweichungen.filter((a) => a.bekannt);
  if (offen.length) { z.push(`  Open deviations (${offen.length}):`); for (const a of offen) z.push(`    ✗ ${saeubere(abwText(a))}`); }
  if (bekannt.length) { z.push(`  Known deviations (${bekannt.length}, do not fail; case names are folders in korpus/, in German):`); for (const a of bekannt) z.push(`    · ${saeubere(abwText(a))}`); }
  if (w.zusatz.length) z.push(`  Additional findings on bad cases (not expected, not an error): ${w.zusatz.length}`);
  z.push(w.ok ? '  Result: passed' : `  Result: NOT passed (${offen.length} open deviation${offen.length === 1 ? '' : 's'})`);
  return z.join('\n');
}

/** Die Seite docs/METRICS.md. `datum` kommt als Parameter, damit derselbe Korpus dieselbe Datei ergibt. */
export function alsMarkdown(w, { datum, filter = [] } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(datum))) throw new Error('alsMarkdown: date must be YYYY-MM-DD');
  const g = w.gesamt;
  const befehl = `node bin/schleuse.mjs selftest --format md --date ${datum}${filter.length ? ` --rule ${filter.join(',')}` : ''}`;
  const z = [];
  z.push('# Metrics', '');
  z.push(`Generated on ${datum} with \`${befehl}\`. Do not edit by hand: \`npm test\` checks that this file matches the corpus.`, '');
  z.push(`**Corpus:** ${g.boese} bad cases (they reproduce the *shape* of known attacks, the content is an inert placeholder) and ${g.gut} good cases (harmless changes that are easy to confuse). Everything is in [\`korpus/\`](../korpus/), one folder per case with a reason. The case names and reasons there are in German.`, '');
  z.push('## Total', '');
  z.push('| | Result |', '|---|---|');
  z.push(`| Expected findings reported (at the expected level) | ${quoteText(g.trefferquote)} |`);
  z.push(`| Bad cases fully detected | ${quoteText(g.boeseKomplett)} |`);
  z.push(`| Good cases with a false alarm (warn or higher) | ${quoteText(g.guteMitAlarm)} |`);
  z.push(`| Deviations | ${g.bekannt} known, ${g.offen} open |`, '');
  z.push('## Per rule', '');
  z.push('Hits: of the bad cases that expect this rule, how many it reports at the expected level. False alarms: good cases on which it reports warn or higher.', '');
  z.push('| Rule | Hits | False alarms |', '|---|---:|---:|');
  for (const r of w.regeln) z.push(`| \`${r.id}\` | ${quoteText(r.trefferquote)} | ${quoteText(r.fehlalarmquote)} |`);
  z.push('');
  const bekannt = w.abweichungen.filter((a) => a.bekannt);
  const offen = w.abweichungen.filter((a) => !a.bekannt);
  if (offen.length) {
    z.push('## Open deviations', '');
    for (const a of offen) z.push(`- \`${a.kennung}\`: ${ART_WORT[a.art]} for ${md(a.regel)} (expected ${md(a.erwartet)}, found ${md(a.gefunden ?? 'nothing')})`);
    z.push('');
  }
  if (bekannt.length) {
    z.push('## Known deviations', '');
    z.push('These cases show known limits of the rules. They count in the rates above but do not fail the self-test. If one disappears, the self-test fails until the corpus is updated.', '');
    for (const a of bekannt) z.push(`- \`${a.kennung}\` (${ART_WORT[a.art]}, \`${a.regel}\`, found: ${md(a.gefunden ?? 'nothing')}): ${md(a.grund)}`);
    z.push('');
  }
  const ohne = w.regeln.filter((r) => !r.faelle);
  if (ohne.length) {
    z.push('## Rules without a bad case in the corpus', '');
    for (const r of ohne) z.push(`- \`${r.id}\`: ${md(OHNE_FALL[r.id] || 'no case in the corpus yet.')}`);
    z.push('');
  }
  z.push('## What these numbers say', '');
  z.push('They show how well each rule recognises the shape it was built for and how often it reports a harmless change that looks similar. The bad cases reproduce shapes known from reports on PolinRider and related campaigns; the good cases were chosen because they are easy to confuse.', '');
  z.push('They say nothing about unknown attacks. Someone who knows the rules can build an attack that none of them reports. A hit rate of 100% only means that no known shape in this corpus slips through. The false alarm rate holds for this corpus, not for every project; real projects contain other harmless files. The field test against real pull requests is in [FIELD-TEST.md](FIELD-TEST.md).', '');
  return z.join('\n');
}

const alsQuote = ({ zaehler, nenner, anteil }) => ({ count: zaehler, of: nenner, rate: anteil });

/** Für --format json: nach außen nur englische Namen. */
export function alsJson(w, { datum = null, filter = [], hygiene = [] } = {}) {
  const g = w.gesamt;
  return {
    ...(datum ? { date: datum } : {}), filter, ok: w.ok && !hygiene.length,
    total: {
      bad: g.boese, good: g.gut, expected: g.erwartungen, hits: g.treffer, missed: g.uebersehen, wrongLevel: g.falscheStufe,
      hitRate: alsQuote(g.trefferquote), badFullyDetected: alsQuote(g.boeseKomplett),
      falseAlarms: g.fehlalarme, goodWithFalseAlarm: alsQuote(g.guteMitAlarm), knownDeviations: g.bekannt, openDeviations: g.offen,
    },
    rules: w.regeln.map((r) => ({
      id: r.id, cases: r.faelle, hits: r.treffer, missed: r.uebersehen, wrongLevel: r.falscheStufe, goodCases: r.gut, falseAlarms: r.fehlalarme,
      hitRate: alsQuote(r.trefferquote), falseAlarmRate: alsQuote(r.fehlalarmquote),
    })),
    deviations: w.abweichungen.map((a) => ({
      case: a.kennung, caseType: a.fallArt === 'boese' ? 'bad' : 'good', kind: ART_WORT[a.art], rule: a.regel,
      expected: a.erwartet, found: a.gefunden, known: a.bekannt, reason: a.grund,
    })),
    additional: w.zusatz.map((a) => ({ case: a.kennung, rule: a.regel, level: a.stufe, file: a.datei })),
    hygiene,
  };
}
