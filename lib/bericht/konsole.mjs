import { STUFEN, zaehle } from '../befund.mjs';

export const F = { rot: '\x1b[38;2;255;85;85m', gelb: '\x1b[38;2;241;250;140m', grau: '\x1b[38;2;98;114;164m', gruen: '\x1b[38;2;80;250;123m', cyan: '\x1b[38;2;139;233;253m', fett: '\x1b[1m', aus: '\x1b[0m' };
export const FARBE = { block: F.rot, warn: F.gelb, info: F.grau };
const WORT = { block: 'BLOCK', warn: 'WARN ', info: 'INFO ' };

/** Ein Satz am Ende: Die Zahlen vom Anfang sind bei langen Berichten schon aus dem Fenster gelaufen. */
function fazit({ befunde, konfig }) {
  const failOn = konfig?.failOn ?? 'block';
  const treffer = befunde.filter((b) => STUFEN.indexOf(b.stufe) >= STUFEN.indexOf(failOn));
  const ab = failOn === 'block' ? 'block' : `${failOn} or higher`;
  if (!treffer.length) return `passed, nothing at ${ab}. What is listed above is still worth a look.`;
  const dateien = new Set(treffer.map((b) => b.datei)).size;
  const eins = treffer.length === 1;
  return `NOT passed. ${treffer.length} ${eins ? 'finding' : 'findings'} at ${ab} in ${dateien} ${dateien === 1 ? 'file' : 'files'}. Read ${eins ? 'it' : 'them'} before anyone merges, checks out or runs this.`;
}

export function toConsole(ergebnis, { farben = process.stdout.isTTY } = {}) {
  const c = (code, s) => (farben ? code + s + F.aus : s);
  const { befunde, meta = {} } = ergebnis;
  const z = zaehle(befunde);
  const z1 = [];
  z1.push(c(F.fett, `Schleuse · ${meta.ziel || ''}${meta.headSha ? ` · commit ${meta.headSha.slice(0, 7)}` : ''} · ${meta.dateien ?? '?'} files checked`));
  if (!befunde.length) {
    z1.push(c(F.gruen, '  Nothing suspicious. That does not mean safe, only: none of the shapes Schleuse knows.'));
  } else {
    z1.push(`  ${c(F.rot, z.block + ' block')} · ${c(F.gelb, z.warn + ' warn')} · ${c(F.grau, z.info + ' info')}`);
    const gezeigt = new Set(); // Mehrere Regeln treffen oft dieselbe Zeile: Der Auszug steht dann nur beim ersten Befund.
    for (const b of befunde) {
      z1.push(`  ${c(FARBE[b.stufe], WORT[b.stufe])} ${c(F.cyan, b.regel)}  ${b.datei}${b.zeile ? ':' + b.zeile : ''}`);
      z1.push(c(F.grau, `        ${b.warum}${b.urspruenglich ? ` (changed from ${b.urspruenglich} by the configuration)` : ''}`));
      for (const d of b.details || []) z1.push(c(F.grau, `          - ${d}`));
      const stelle = `${b.datei}:${b.zeile}:${b.auszug}`;
      if (b.auszug && !gezeigt.has(stelle)) z1.push(c(F.grau, `        › ${b.auszug}`));
      gezeigt.add(stelle);
    }
  }
  const u = ergebnis.unterdrueckt || [];
  if (u.length) {
    z1.push(c(F.fett, `  ${u.length} finding(s) suppressed by .schleuse.json:`));
    for (const x of u) z1.push(c(F.grau, `    · ${x.regel}  ${x.datei}${x.zeile ? ':' + x.zeile : ''}  - suppressed because: ${x.grund}`));
  }
  if (meta.nichtAnwendbar?.length) z1.push(c(F.grau, `  not applicable in a scan: ${meta.nichtAnwendbar.map((r) => r.id).join(', ')} (only meaningful for changes)`));
  for (const h of meta.hinweise || []) z1.push(c(F.gelb, `  ! ${h}`));
  if (befunde.length) z1.push(c(F.fett, `  Result: ${fazit(ergebnis)}`));
  return z1.join('\n');
}

/**
 * Fremdtext darf im Job-Log keinen Befehl an den Runner bilden. Er kennt zwei Formen: `::befehl::` am Zeilenanfang (auch nach
 * Weißraum) und die alte `##[befehl]` an jeder Stelle der Zeile. Ein Nullbreiten-Zeichen trennt beide
 * (auch falls .NET es beim Suchen überliest: Dann beginnt der Befehlsname mit `[` oder `:`, und so heißt keiner).
 * CR zuerst weg, sonst entsteht aus `#\r#[` danach doch noch ein Befehl.
 */
export function fuersLog(s) {
  return String(s).replace(/\r/g, '').replace(/^([^\S\n]|\u0085)*(?=::)/gm, '$&\u200b').replace(/##(?=\[)/g, '##\u200b');
}
