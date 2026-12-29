// Übersicht von `schleuse prs` als Konsolentabelle, Markdown und JSON. Titel und Gründe sind schon gesäuberter Fremdtext.
import { F, FARBE } from './konsole.mjs';
import { code } from './markdown.mjs';
import { auszug } from '../diff.mjs';
import { kurzTitel } from '../uebersicht.mjs';

const KEIN_BEFUND = 'none';
const commit = (sha) => String(sha || '?').slice(0, 7);
const pull = (n) => `${n} open pull request${n === 1 ? '' : 's'}`;
const mindestens = (u) => (u.offenMindestens ? 'at least ' : '');
const HINWEIS_SAUBER = 'No finding does not mean safe, only: none of the shapes Schleuse knows.';

const zahlen = ({ anzahl: a, stufe }) => (stufe === KEIN_BEFUND ? 'no finding' : `${a.block} block · ${a.warn} warn · ${a.info} info`);
/** Was neben den Befunden nicht untergehen darf. */
const extra = (p) => [p.unterdrueckt ? `${p.unterdrueckt} suppressed` : '', p.teilweise ? 'only partly read' : ''].filter(Boolean).join(', ');
const jenseitsText = (u) => `${mindestens(u)}${u.jenseits} older open pull request${u.jenseits === 1 ? ' was' : 's were'} not checked (--limit ${u.limit}, newest first)`;
const kopf = (u) => `${mindestens(u)}${pull(u.offen)}, ${u.geprueft.length} checked`;

function fazit(u) {
  const treffer = u.geprueft.filter((p) => p.erreicht).map((p) => `#${p.nummer}`);
  const offen = u.nichtGeprueft.length;
  const rest = offen ? ` ${offen} could not be checked, so nothing is known about ${offen === 1 ? 'it' : 'them'}.` : '';
  if (treffer.length) return `NOT passed: ${treffer.join(', ')}. Details: schleuse pr ${u.ziel}${treffer[0]}.${rest}`;
  if (offen) return `INCOMPLETE.${rest}`;
  return u.geprueft.length ? 'passed, no checked pull request reaches its threshold.' : 'nothing to check.';
}

export function uebersichtKonsole(u, { farben = process.stdout.isTTY } = {}) {
  const c = (f, s) => (farben ? f + s + F.aus : s);
  const z = [c(F.fett, `Schleuse · ${u.ziel} · ${kopf(u)}`)];
  const breite = Math.max(0, ...[...u.geprueft, ...u.nichtGeprueft].map((p) => String(p.nummer).length)) + 1;
  const spalteZahlen = Math.max(0, ...u.geprueft.map((p) => zahlen(p).length));
  const nr = (p) => `#${p.nummer}`.padEnd(breite);
  for (const p of u.geprueft) {
    const wort = p.stufe === KEIN_BEFUND ? c(F.gruen, '-    ') : c(FARBE[p.stufe], p.stufe.toUpperCase().padEnd(5));
    z.push(`  ${wort} ${c(F.cyan, nr(p))}  ${commit(p.headSha)}  ${zahlen(p).padEnd(spalteZahlen)}  ${kurzTitel(p.titel, 80)}`);
    const unten = [p.regeln.join(', '), extra(p)].filter(Boolean).join(' · ');
    if (unten) z.push(c(F.grau, `        ${unten}`));
    for (const h of p.hinweise) z.push(c(F.gelb, `        ! ${auszug(h, 300)}`));
  }
  if (u.nichtGeprueft.length) {
    z.push(c(F.gelb, `  Not checked (${u.nichtGeprueft.length}):`));
    for (const p of u.nichtGeprueft) z.push(`  ?     ${c(F.cyan, nr(p))}  ${commit(p.headSha)}  ${kurzTitel(p.titel, 80)}`, c(F.grau, `        ${p.grund}`));
  }
  if (u.gestoppt) z.push(c(F.gelb, '  ! Stopped early: the GitHub rate limit is used up.'));
  if (u.jenseits) z.push(c(F.gelb, `  ! ${jenseitsText(u)}`));
  if (u.geprueft.some((p) => p.stufe === KEIN_BEFUND)) z.push(`  ${HINWEIS_SAUBER}`);
  z.push(c(F.fett, `  Result: ${fazit(u)}`));
  return z.join('\n');
}

const STUFE_TEXT = { block: '🟥 block', warn: '🟨 warn', info: '⬜ info', none: 'no finding' };

// Titel und Nummern stehen in Code-Spans: So wird aus @name keine Erwähnung, aus einer Adresse kein Link und aus #1 kein Verweis ins falsche Repo.
export function uebersichtMarkdown(u) {
  const z = [`### Schleuse · ${code(u.ziel)}`, '', `**${kopf(u)}.** ${u.geprueft.length ? 'No pull request was checked out or run, only read as text.' : ''}`.trim()];
  if (u.geprueft.length) {
    z.push('', '| Level | PR | Commit | Title | Findings | Rules |', '|---|---|---|---|---|---|');
    for (const p of u.geprueft) z.push(`| ${STUFE_TEXT[p.stufe]} | ${code(`#${p.nummer}`)} | ${code(commit(p.headSha))} | ${code(p.titel)} | ${[zahlen(p), extra(p)].filter(Boolean).join(' · ')} | ${p.regeln.map(code).join(', ')} |`);
  }
  const hinweise = u.geprueft.flatMap((p) => p.hinweise.map((h) => `- ${code(`#${p.nummer}`)}: ${code(auszug(h, 300))}`));
  if (hinweise.length) z.push('', '**Notes**', '', ...hinweise);
  if (u.nichtGeprueft.length) {
    z.push('', `**Not checked (${u.nichtGeprueft.length})**`, '', '| PR | Commit | Title | Reason |', '|---|---|---|---|');
    for (const p of u.nichtGeprueft) z.push(`| ${code(`#${p.nummer}`)} | ${code(commit(p.headSha))} | ${code(p.titel)} | ${code(p.grund)} |`);
  }
  if (u.gestoppt) z.push('', '> ⚠️ Stopped early: the GitHub rate limit is used up.');
  if (u.jenseits) z.push('', `> ⚠️ ${jenseitsText(u)}`);
  if (u.geprueft.some((p) => p.stufe === KEIN_BEFUND)) z.push('', HINWEIS_SAUBER);
  z.push('', `Result: ${code(fazit(u))}`);
  return z.join('\n') + '\n';
}

export function uebersichtJson(u) {
  return {
    repository: u.ziel, open: u.offen, openIsMinimum: u.offenMindestens, limit: u.limit, beyondLimit: u.jenseits, stoppedByRateLimit: u.gestoppt,
    pullRequests: u.geprueft.map((p) => ({
      number: p.nummer, title: p.titel, headSha: p.headSha, level: p.stufe, counts: p.anzahl, rules: p.regeln,
      partlyRead: p.teilweise, suppressed: p.unterdrueckt, notes: p.hinweise, failOn: p.failOn, reachesFailOn: p.erreicht,
    })),
    notChecked: u.nichtGeprueft.map((p) => ({ number: p.nummer, title: p.titel, headSha: p.headSha, reason: p.grund, rateLimit: p.wegenLimit })),
  };
}
