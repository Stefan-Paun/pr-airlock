// Felder des SARIF-Berichts, an denen GitHub Code Scanning einen Fund wiedererkennt und einordnet.
import { createHash } from 'node:crypto';
import { REGEL_STUFEN, REGEL_SPANNE } from '../konfig/regelliste.mjs';

export const LEVEL = { block: 'error', warn: 'warning', info: 'note' };
const SCHWERE = { block: '8.0', warn: '5.0', info: '2.0' };

/** Dateiname als URI-Referenz: jedes Segment kodiert, `/` bleibt. Ein halbes Emoji (gekürzter Name) ließe encodeURIComponent sonst werfen. */
export const alsUri = (datei) => String(datei).toWellFormed().split('/').map(encodeURIComponent).join('/');

/**
 * Übliche Stufe und Schlagwörter einer Regel. `security-severity` folgt der höchsten Stufe, die sie melden kann: GitHub kennt den Wert nur
 * je Regel, und ein block (z. B. `check/incomplete`) soll dort nicht als mittel gelten. Kennungen außerhalb der Liste (`marker/*`, `config/*`) gelten als block.
 */
export function regelFelder(id) {
  const stufe = REGEL_STUFEN.get(id) ?? 'block';
  return { defaultConfiguration: { level: LEVEL[stufe] }, properties: { tags: ['security'], 'security-severity': SCHWERE[REGEL_SPANNE.get(id)?.max ?? stufe] } };
}

/**
 * Fingerabdrücke für einen Lauf: gleich, solange Regel, Datei und Auszug gleich bleiben, egal in welcher Zeile. Die Nummer am Ende
 * unterscheidet gleiche Funde in der Reihenfolge des Berichts. GitHub wertet nur `primaryLocationLineHash` aus.
 */
export function fingerabdruecke() {
  const gesehen = new Map();
  return ({ regel, datei, auszug }) => {
    const text = String(auszug ?? '').replace(/\s+/g, ' ').trim();
    const hash = createHash('sha256').update(JSON.stringify([regel, datei, text])).digest('hex');
    const nummer = (gesehen.get(hash) ?? 0) + 1;
    gesehen.set(hash, nummer);
    const wert = `${hash}:${nummer}`;
    return { partialFingerprints: { primaryLocationLineHash: wert, 'schleuse/v1': wert } };
  };
}
