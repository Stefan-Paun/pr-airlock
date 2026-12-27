// Bekannte Literale. Sie fangen die heutigen Varianten sicher; die Strukturregeln in anhang.mjs fangen die nächste.
import { befund } from '../befund.mjs';

const Q = { osm: 'OpenSourceMalware PolinRider dossier (2026-04-11) + YARA polinrider_payload', shadcn: 'shadcn-ui/ui#11971 (2026-09-20)', safedep: 'SafeDep: PolinRider moves to Python (2026-11-24, updated 2026-11-28); PolinRider switches to Ethereum C2 (2026-09-30)', osm14: 'OpenSourceMalware/PolinRider#14 (2026-11-01)' };

export const MARKER = [
  { id: 'polinrider-v1', text: 'rmcej%otb%', warum: 'Signature marker of PolinRider variant 1', quelle: Q.osm },
  { id: 'polinrider-v1-decoder', text: '_$_1e42', warum: 'Decoder function of PolinRider variant 1', quelle: Q.osm },
  { id: 'polinrider-v1-seed', text: '2857687', warum: 'Shuffle seed of PolinRider variant 1', quelle: Q.osm, nur: /global|_\$_|\(\s*['"][^'"]+['"]\s*,\s*2857687\s*\)/ },
  { id: 'polinrider-v2', text: 'Cot%3t=shtP', warum: 'Signature marker of PolinRider variant 2', quelle: Q.osm },
  { id: 'polinrider-v2-seed', text: '1111436', warum: 'Shuffle seed of PolinRider variant 2', quelle: Q.osm, nur: /global|MDy|\(\s*['"][^'"]+['"]\s*,\s*1111436\s*\)/ },
  { id: 'polinrider-global-bang', text: "global['!']", warum: 'Injection global of PolinRider variant 1', quelle: Q.osm },
  { id: 'polinrider-global-v', text: "global['_V']", warum: 'Injection global of PolinRider variant 2', quelle: Q.osm },
  { id: 'polinrider-v3-tag', regex: /\bglobal\.i\s*=\s*['"]A\d{1,3}-[\w*_-]{1,16}['"]/, warum: 'Version tag global.i=\'A…\' of the third variant (packed with javascript-obfuscator, eval/atob)', quelle: Q.shadcn },
  { id: 'polinrider-xor-1', text: '2[gWfGj;<:-93Z^C', warum: 'XOR key of the payload stage', quelle: Q.osm },
  { id: 'polinrider-xor-2', text: 'm6:tTh^D)cBz?NM]', warum: 'XOR key of the payload stage (secondary)', quelle: Q.osm },
  { id: 'polinrider-c2-tron-1', text: 'TMfKQEd7TJJa5xNZJZ2Lep838vrzrs7mAP', warum: 'TRON dead-drop address (C2)', quelle: Q.osm },
  { id: 'polinrider-c2-tron-2', text: 'TXfxHUet9pJVU1BgVkBAbrES4YUc1nGzcG', warum: 'TRON dead-drop address (C2, secondary)', quelle: Q.osm },
  { id: 'polinrider-c2-aptos-1', text: '0xbe037400670fbf1c32364f762975908dc43eeb38759263e7dfcdabc76380811e', warum: 'Aptos dead-drop address (C2)', quelle: Q.osm },
  { id: 'polinrider-c2-aptos-2', text: '0x3f0e5781d0855fb460661ac63257376db1941b2bb522499e4757ecb3ebd5dce3', warum: 'Aptos dead-drop address (C2, secondary)', quelle: Q.osm },
  { id: 'polinrider-c2-host', regex: /(?<![\w.-])(?:260120|default-configuration)\.vercel\.app(?![\w.-])/, warum: 'Known PolinRider/TasksJacker C2 host', quelle: Q.osm },
  { id: 'blockchain-dead-drop', stufe: 'warn', regex: /api\.trongrid\.io\/v1\/accounts\/T[1-9A-HJ-NP-Za-km-z]{33}\/transactions|fullnode\.mainnet\.aptoslabs\.com\/v1\/accounts\/0x[0-9a-f]{64}\/transactions/, warum: 'Queries the latest transactions of a fixed blockchain address. PolinRider loaders fetch their second stage this way. Legitimate in wallet code, not in config files.', quelle: Q.osm },
  // Ethereum-Adressen aus zwei SafeDep-Berichten: vorerst nur warn. Schreibweise egal, Adressen gelten auch klein geschrieben.
  { id: 'polinrider-eth-python', stufe: 'warn', regex: /0x3b1574417524c11a7403c4b232CAcBb320CceBC6/i, warum: 'Ethereum dead-drop address of the Python loader (375 repositories)', quelle: Q.safedep },
  { id: 'polinrider-eth-typescript', stufe: 'warn', regex: /0xa56f613D8E5339F799B38E2b2c4B2D07f811e019|MHhhNTZmNjEzRDhFNTMzOUY3OTlCMzhFMmIyYzRCMkQwN2Y4MTFlMDE5/i, warum: 'Ethereum dead-drop address of the TypeScript loader (528 repositories), plain or as Base64', quelle: Q.safedep },
  { id: 'polinrider-eth-c2', stufe: 'warn', regex: /0x1eEf0849EDa15d87f64e51C73C8442Cf3c8bCEF3|0xa322E5f3D311D3080e6f0121063e9aDC2490Ef1a|33ff3edaf55a8e03dcbc7cb40d498a49/i, warum: 'Ethereum address whose transactions tell the loaders their C2 server', quelle: Q.safedep },
  { id: 'polinrider-staking-uuid', text: 'e9b53a7c-2342-4b15-b02d-bd8b8f6a03f9', warum: 'UUID of the weaponised StakingGame template', quelle: Q.osm },
  // Der Teil zwischen push und --no-verify hört am nächsten „git push -uf origin“ auf. Mit einem bloßen .* liefe jeder Anfang bis zum
  // Zeilenende: quadratische Zeit in einer langen Zeile. Gefunden wird dasselbe.
  { id: 'polinrider-propagation', regex: /\btemp_auto_push\.bat\b|LAST_COMMIT_TEXT|git push -uf origin (?:(?!git push -uf origin ).)*?--no-verify/, warum: 'Propagation script (amend + force-push), including the GIT_AUTHOR_DATE variant', quelle: Q.osm14 },
];

export const DATEINAMEN = [
  { id: 'polinrider-bat', min: 'warn', regex: /(?:^|\/)(?:temp_auto_push|config)\.bat$/i, warum: 'Propagation or orchestrator script of the campaign', quelle: Q.osm },
];
// „config.bat“ heißt auch manches harmlose Skript. In einem Unterordner blockt der Name nur zusammen mit einem Inhalt, der zur Kampagne passt:
// Historie umschreiben und pushen, Commit-Daten fälschen, etwas laden oder Node starten.
const BAT_HARMLOS_MOEGLICH = /\/config\.bat$/i;
const BAT_INHALT = /temp_auto_push|LAST_COMMIT_|GIT_(?:AUTHOR|COMMITTER)_DATE|\bgit(?:\.exe)?\b[^\n]{0,200}\b(?:push|commit|config)\b|\b(?:node|curl|bitsadmin|certutil|mshta|wscript|cscript|powershell|pwsh)(?:\.exe)?\b/i;

export function pruefeMarker(datei, added) {
  const out = [];
  const pfad = datei.filename;
  for (const d of DATEINAMEN) {
    if (!d.regex.test(pfad)) continue;
    const nurName = BAT_HARMLOS_MOEGLICH.test(pfad) && added.length > 0 && !added.some((a) => BAT_INHALT.test(a.text.replace(/\^/g, ''))); // ^ ist das Escape-Zeichen von cmd.exe
    out.push(befund({ regel: `marker/${d.id}`, stufe: nurName ? 'warn' : 'block', datei: pfad, quelle: d.quelle,
      warum: nurName ? 'Named like the orchestrator script of the campaign (config.bat), but it sits in a subfolder and shows no matching content.' : d.warum }));
  }
  // Erst ein Blick auf den Gesamttext: bei 1,7 Mio. Zeilen spart das Millionen Regex-Läufe.
  const voll = added.map((a) => a.text).join('\n');
  const kandidaten = MARKER.filter((m) => (m.regex ? m.regex.test(voll) : voll.includes(m.text)));
  const gesehen = new Set();
  if (!kandidaten.length) return out;
  for (const { zeile, text } of added) {
    if (gesehen.size === kandidaten.length) break;
    for (const m of kandidaten) {
      if (gesehen.has(m.id)) continue;
      const trifft = m.regex ? m.regex.test(text) : text.includes(m.text);
      if (!trifft) continue;
      if (m.nur && !m.nur.test(text)) continue;
      gesehen.add(m.id);
      out.push(befund({ regel: `marker/${m.id}`, stufe: m.stufe || 'block', datei: pfad, zeile, text, warum: m.warum, quelle: m.quelle }));
    }
  }
  return out;
}
