// Lokal: .schleuse.json vom Merge-Base lesen, nie aus dem Arbeitsstand. Nur über den abgeschotteten git-Aufruf aus lib/git.mjs.
import { KONFIG_DATEI } from './aenderung.mjs';
import { MAX_BYTES } from './schema.mjs';
import { git, loeseRev, blobBytes } from '../git.mjs';

/**
 * SHA der .schleuse.json an einem Commit, null = dort gibt es keine. Kann git den Baum nicht lesen, wirft es:
 * „nicht lesbar“ darf nie wie „nicht vorhanden“ aussehen, sonst gilt still der Standard.
 */
export async function konfigBlob(repo, commit) {
  const { bytes } = await git(repo, ['ls-tree', '-z', '--full-tree', commit, '--', KONFIG_DATEI], { max: 1024 });
  return /^\d+ \w+ ([0-9a-f]{40,64})\t/.exec(bytes.toString('utf8'))?.[1] ?? null;
}

export async function konfigAusMergeBase(ref, { cwd = process.cwd() } = {}) {
  if (!/^[A-Za-z0-9_][A-Za-z0-9_./@^~-]{0,200}$/.test(ref || '') || ref.includes('..')) throw new Error(`Invalid reference for --base: ${String(ref).slice(0, 60)}`);
  let basis;
  try { basis = (await git(cwd, ['merge-base', 'HEAD', ref], { max: 1024 })).bytes.toString('utf8').trim(); } catch { await loeseRev(cwd, 'HEAD'); throw new Error(`No merge-base found between HEAD and ${ref}`); }
  if (!/^[0-9a-f]{40,64}$/.test(basis)) throw new Error('Merge-base not readable');
  try {
    const sha = await konfigBlob(cwd, basis);
    return { basis, text: sha ? await blobBytes(cwd, sha, MAX_BYTES + 1) : null };
  } catch (e) { throw new Error(`${KONFIG_DATEI} at the merge-base ${basis.slice(0, 7)} is not readable: ${e.message}`); }
}
