// Vor der Umstellung auf Englisch (27.12.2026) waren Regel-Kennungen, Stufen, Schwellen und Felder deutsch. Alte Namen gelten in .schleuse.json und bei
// `selftest --rule` weiter und werden hier in die neuen übersetzt. Ausgegeben werden nur die neuen.
// Alles als Map: Schlüssel aus fremden Dateien wie "constructor" treffen so nie etwas Geerbtes.

export const ALTE_REGELN = new Map(Object.entries({
  'anhang/fuellung': 'appended/padding',
  'anhang/riesenzeile': 'appended/huge-line',
  'anhang/global-tag': 'appended/global-tag',
  'tarnung/magic-bytes': 'disguise/magic-bytes',
  'tarnung/base64-block': 'disguise/base64-block',
  'tarnung/unsichtbar': 'disguise/invisible',
  'tarnung/ketten-lader': 'disguise/chain-loader',
  'projekt/workflow-pwn-request': 'project/workflow-pwn-request',
  'projekt/workflow-aus-fork': 'project/workflow-from-fork',
  'projekt/gitignore-versteck': 'project/gitignore-hide',
  'projekt/neues-skript-im-root': 'project/new-script-in-root',
  'lieferkette/lock-ohne-manifest': 'supply-chain/lock-without-manifest',
  'lieferkette/quelle-gewechselt': 'supply-chain/source-changed',
  'lieferkette/direkt-von-git-oder-url': 'supply-chain/direct-from-git-or-url',
  'lieferkette/install-skript': 'supply-chain/install-script',
  'lieferkette/registry-umgebogen': 'supply-chain/registry-redirected',
  'lieferkette/namensnaehe': 'supply-chain/similar-name',
  'pruefung/unvollstaendig': 'check/incomplete',
  'anhang/*': 'appended/*', 'tarnung/*': 'disguise/*', 'projekt/*': 'project/*', 'lieferkette/*': 'supply-chain/*', 'pruefung/*': 'check/*',
}));
export const ALTE_STUFEN = new Map(Object.entries({ aus: 'off', hinweis: 'info', warnung: 'warn', fehler: 'block' }));
export const ALTE_SCHWELLEN = new Map(Object.entries({ fuellung: 'padding', fuehrend: 'leading', mindestCode: 'minCode', riesenzeile: 'hugeLine', entropie: 'entropy' }));
export const ALTE_FELDER = new Map(Object.entries({ regeln: 'rules', ausnahmen: 'exceptions', schwellen: 'thresholds' }));
export const ALTE_AUSNAHME_FELDER = new Map(Object.entries({ pfad: 'path', regel: 'rule', grund: 'reason' }));

/** Alter Name → neuer Name; alles andere bleibt, wie es ist. */
export const neuerName = (alt, name) => alt.get(name) ?? name;
