import { zaehle } from '../befund.mjs';
import { saeubere } from '../diff.mjs';

// Fremdtext in Markdown entschärfen: Code-Spans ohne Backticks, kein HTML, keine Link-Syntax.
export const md = (s) => saeubere(s).replace(/\r?\n/g, ' ').replace(/[\\`*_\[\]()<>|#~]/g, (c) => '\\' + c);
// Code-Spans: Backticks, Pipes (zerstören Tabellen) und spitze Klammern durch ähnliche Zeichen ersetzen.
export const code = (s) => '`' + saeubere(s).replace(/\r?\n/g, '\u240a').replace(/`/g, 'ˋ').replace(/\|/g, '¦').replace(/</g, '‹').replace(/>/g, '›') + '`';

const STUFE_TEXT = { block: '🟥 block', warn: '🟨 warn', info: '⬜ info' };

export function toMarkdown(ergebnis) {
  const { befunde, meta = {} } = ergebnis;
  const z = zaehle(befunde);
  const z1 = ['<!-- schleuse -->', `### Schleuse · ${md(meta.ziel || '')}${meta.headSha ? ` · commit ${md(meta.headSha.slice(0, 7))}` : ''}`, ''];
  if (!befunde.length) {
    z1.push(`✅ Nothing suspicious in ${meta.dateien ?? '?'} ${meta.modus === 'scan' ? 'tracked' : 'changed'} files. That does not mean safe, only: none of the shapes Schleuse knows.`);
  } else {
    z1.push(`**${z.block} block · ${z.warn} warn · ${z.info} info** in ${meta.dateien ?? '?'} ${meta.modus === 'scan' ? 'tracked' : 'changed'} files. ${meta.modus === 'patch' ? 'The patch was only read as text, none of it was applied or run.' : meta.modus ? 'The content was only read with git, none of it was run.' : 'This PR was not checked out or run, only read as text.'}`, '');
    z1.push('| Level | Rule | File | Why |', '|---|---|---|---|');
    for (const b of befunde) {
      z1.push(`| ${STUFE_TEXT[b.stufe]} | ${code(b.regel)} | ${code(b.datei + (b.zeile ? ':' + b.zeile : ''))} | ${md(b.warum)}${b.urspruenglich ? md(` (changed from ${b.urspruenglich} by the configuration)`) : ''} |`);
    }
    for (const b of befunde.filter((x) => x.details?.length)) {
      z1.push('', `**${code(b.regel)}**`, ...b.details.map((d) => `- ${md(d)}`));
    }
    z1.push('', '<details><summary>Excerpts (text only, shortened)</summary>', '');
    for (const b of befunde.filter((x) => x.auszug)) z1.push(`- ${code(b.regel)} ${code(b.datei)}: ${code(b.auszug)}`);
    z1.push('', '</details>');
  }
  const u = ergebnis.unterdrueckt || [];
  if (u.length) {
    z1.push('', `<details><summary>${u.length} finding(s) suppressed by .schleuse.json</summary>`, '', '| Rule | File | Suppressed because |', '|---|---|---|');
    for (const x of u.slice(0, 100)) z1.push(`| ${code(x.regel)} | ${code(x.datei + (x.zeile ? ':' + x.zeile : ''))} | ${md(x.grund)} (${code(x.muster)}) |`);
    if (u.length > 100) z1.push('', `… and ${u.length - 100} more; the console output (job log) lists all of them`);
    z1.push('', '</details>');
  }
  if (meta.nichtAnwendbar?.length) z1.push('', `> ℹ️ ${code('Not applicable in a scan: ' + meta.nichtAnwendbar.map((r) => r.id).join(', '))}`);
  for (const h of meta.hinweise || []) z1.push('', `> ⚠️ ${code(h)}`);
  z1.push('', `<sub>${meta.modus ? 'Schleuse reads the content only as data.' : 'Schleuse reads incoming pull requests only as data through the GitHub API.'} Rules: appended payloads, known PolinRider markers, disguised files, autostart, project hygiene, supply chain.</sub>`);
  return z1.join('\n') + '\n';
}
