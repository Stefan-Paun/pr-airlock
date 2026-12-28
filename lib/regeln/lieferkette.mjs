// Lieferkette: Angriffe über Abhängigkeiten, ohne eine einzige auffällige Codezeile.
// Strukturelle Warnzeichen in package.json, Lockfiles und .npmrc/.yarnrc*, rein aus dem Diff, ohne Netz.
// Stufen vorsichtig: Nur eindeutige Fälle (Quelle eines bekannten Pakets gewechselt, Registry umgebogen) blocken,
// damit normale Dependabot-/Renovate-Updates keinen Alarm auslösen.
import { posix } from 'node:path';
import { befund, STUFEN } from '../befund.mjs';
import { dateiname, parsePatch } from '../diff.mjs';
import { manifestAenderung, lockAenderung, lockFormat, quelle, algorithmus, ABSCHNITTE } from '../lieferkette/leser.mjs';

const Q = {
  lock: 'Lockfile injection (lockfile diffs are rarely read): resolved addresses and integrity decide what gets installed',
  git: 'npm documentation: git, tarball and file dependencies bypass the registry, the integrity value and the pinned version',
  install: 'Common supply-chain vector: install scripts of new or updated packages',
  rc: 'npm/Yarn configuration: registry, scope registry, strict-ssl, checksumBehavior',
  name: 'Typosquatting: package name close to an existing one',
};

const PRUEFEN = {
  'supply-chain/lock-without-manifest': 'Check: who regenerated the lockfile, and is every changed version intended (security update, npm update)?',
  'supply-chain/source-changed': 'Check: regenerate the lockfile (npm install / yarn / pnpm install) and compare; do not accept an address outside the registry.',
  'supply-chain/direct-from-git-or-url': 'Check: why not from the registry? Pin the commit (#<sha>) or switch to a published version.',
  'supply-chain/install-script': 'Check: what the install script of the package does; if in doubt, install with --ignore-scripts.',
  'supply-chain/registry-redirected': 'Check: does the registry belong to your team? Never accept a change that turns off TLS or checksums.',
  'supply-chain/similar-name': 'Check: is this really the intended package and not a typo lookalike?',
};

// Pakete, für die ein Lockfile auch ohne package.json-Änderung neu aufgelöst wird, sind normal → Hinweis genügt.
const MANIFEST_NAMEN = new Set(['package.json', 'pnpm-workspace.yaml']);
const RC = /(?:^|\/)\.(?:npmrc|yarnrc|yarnrc\.yml)$/;
const IN_NODE_MODULES = /(?:^|\/)node_modules\//;
/**
 * rc-Datei, bei der der Diff allein nicht reicht: Es gibt keinen (NUL-Byte, zu groß), oder sie kommt von einem anderen
 * Namen oder Ort und wirkt erst dort. npm und yarn lesen den ganzen Inhalt, also zählt er hier ganz als neu.
 */
export const rcBrauchtGanz = (d) => d.status !== 'removed' && RC.test(d.filename) && !IN_NODE_MODULES.test(d.filename)
  && (!d.patch || d.status === 'renamed' || d.status === 'copied');
const OEFFENTLICH_WARN = new Set(['npm.pkg.github.com']);
/** Umbenannt, und erst der neue Name macht daraus ein Manifest oder ein Lockfile dieses Formats: Es gibt keinen Stand zum Vergleichen. */
const erstDurchNamen = (d, art) => (d.status === 'renamed' || d.status === 'copied') && art(d.previous_filename ?? '') !== art(d.filename);

/** Sammelt je Datei und Regel alle Einzelfälle und baut daraus einen Befund mit der höchsten Stufe. */
function sammler() {
  const m = new Map();
  return {
    add(regel, datei, stufe, { zeile = null, text = '', grund, detail }) {
      const k = `${datei}|${regel}`;
      const s = m.get(k) || { regel, datei, stufe, zeile, text, gruende: [], details: [] };
      if (STUFEN.indexOf(stufe) > STUFEN.indexOf(s.stufe)) Object.assign(s, { stufe, zeile, text });
      if (grund && !s.gruende.includes(grund)) s.gruende.push(grund);
      if (detail) s.details.push(detail);
      m.set(k, s);
    },
    befunde: () => [...m.values()].map((s) => befund({
      regel: s.regel, stufe: s.stufe, datei: s.datei, zeile: s.zeile, text: s.text,
      warum: `${s.gruende.join(' ')} ${PRUEFEN[s.regel]}`, quelle: Q[QUELLE_VON[s.regel]], details: s.details,
    })),
  };
}
const QUELLE_VON = {
  'supply-chain/lock-without-manifest': 'lock', 'supply-chain/source-changed': 'lock', 'supply-chain/direct-from-git-or-url': 'git',
  'supply-chain/install-script': 'install', 'supply-chain/registry-redirected': 'rc', 'supply-chain/similar-name': 'name',
};

// Nur der Host einer Adresse geht in den Bericht – nie Pfad, Query oder Zugangsdaten (private Registries hängen dort Tokens an).
const zeigeQuelle = (adresse, format) => {
  const q = adresse == null && format !== 'npm' ? { art: 'registry', host: 'npm' } : quelle(adresse);
  if (q.art === 'registry') return q.host === 'npm' ? 'npm registry' : q.host || '?';
  if (q.art === 'datei') return 'local path';
  const art = q.art === 'unbekannt' ? 'unknown source' : q.art === 'leer' ? 'no address' : q.art;
  return `${art}${q.host ? ` (${q.host})` : ''}`;
};

/** Schwärzt Zugangsdaten in einer Konfigurationszeile: Token-Werte und Benutzer:Passwort in URLs. Die Zeile kommt aus dem PR, deshalb nur Muster mit linearer Zeit. */
export function schwaerze(text) {
  return String(text)
    .replace(/((?:_authToken|_auth|_password|password|npmAuthToken|npmAuthIdent|token|username|email)\s*(?:["']\s*)?[=:]\s*).*/i, '$1***')
    .replace(/(:\/\/)[^/\s@"']*@/g, '$1***@')
    .replace(/(\?)[^\s"']*/g, '$1***');
}

// ---------------------------------------------------------------- .npmrc / .yarnrc / .yarnrc.yml

// Schlüssel dürfen in Anführungszeichen stehen (ini und YAML entfernen sie); .yarnrc.yml kennt auch die Flow-Form {a: {b: c}}.
const RC_REGISTRY = [
  /^\s*["']?(?:(@[\w.-]+):)?registry["']?\s*=\s*["']?([^\s"']+)/i,       // .npmrc
  /^\s*["']?(?:(@[\w.-]+):)?registry["']?\s+["']?([^\s"']+)/i,          // .yarnrc (v1)
  /["']?npmRegistryServer["']?\s*:\s*["']?([^\s"',}]+)/,                // .yarnrc.yml, auch unter npmScopes
];
const RC_TLS_AUS = [/^\s*["']?strict-ssl["']?(?:\s*=\s*|\s+)["']?false\b/i, /["']?enableStrictSsl["']?\s*:\s*["']?false\b/];
const RC_PRUEFSUMME = /["']?checksumBehavior["']?\s*:\s*["']?(ignore|update|reset)\b/;

function pruefeRc(datei, added, s) {
  const pfad = datei.filename;
  let scopeYaml = null;
  // npm trennt Zeilen auch an einem einzelnen CR; sonst verdeckt ein Kommentar davor den Rest.
  for (const { zeile, text: t } of added.flatMap(({ zeile, text }) => text.split('\r').map((teil) => ({ zeile, text: teil })))) {
    if (/^\s*[#;]/.test(t) || !t.trim()) continue;
    const zeige = schwaerze(t);
    const scope = /^\s{2}["']?([\w.-]+)["']?\s*:\s*$/.exec(t); // npmScopes:\n  firma:\n    npmRegistryServer: …
    if (scope) scopeYaml = '@' + scope[1];
    let url = null;
    let scopeName = null;
    for (const [i, re] of RC_REGISTRY.entries()) {
      const m = re.exec(t);
      if (!m) continue;
      url = i === 2 ? m[1] : m[2];
      scopeName = i === 2 ? (/^\s{4,}/.test(t) ? scopeYaml : /npmScopes/.test(t) ? '(scope)' : null) : m[1] || null;
      break;
    }
    if (url) {
      const q = quelle(url);
      const ziel = scopeName ? `Scope ${scopeName} is redirected` : 'The registry is changed';
      // Auszug nur Schlüssel und Host: private Registries tragen Tokens auch im Pfad.
      const kurz = `${scopeName ? scopeName + ':' : ''}registry → ${q.art === 'http' ? 'http://' : ''}${q.host === 'npm' ? 'npm registry' : q.host || '?'}`;
      if (q.art === 'http') s.add('supply-chain/registry-redirected', pfad, 'block', { zeile, text: kurz, grund: `${ziel} to an unencrypted http address.`, detail: `${zeile}: http (${q.host || '?'})` });
      else if (q.host === 'npm') s.add('supply-chain/registry-redirected', pfad, 'info', { zeile, text: kurz, grund: `${ziel} to the public npm registry.`, detail: `${zeile}: npm registry` });
      else if (q.host && OEFFENTLICH_WARN.has(q.host)) s.add('supply-chain/registry-redirected', pfad, 'warn', { zeile, text: kurz, grund: `${ziel} to ${q.host}.`, detail: `${zeile}: ${q.host}` });
      else s.add('supply-chain/registry-redirected', pfad, 'block', { zeile, text: kurz, grund: `${ziel} to another host. Every package${scopeName ? ' of this scope' : ''} then comes from there.`, detail: `${zeile}: ${q.host || 'unreadable address'}` });
      continue;
    }
    const pruef = RC_PRUEFSUMME.exec(t);
    if (RC_TLS_AUS.some((re) => re.test(t))) {
      s.add('supply-chain/registry-redirected', pfad, 'block', { zeile, text: zeige, grund: 'TLS verification of the registry is turned off.', detail: `${zeile}: TLS off` });
    } else if (pruef && pruef[1] === 'ignore') {
      s.add('supply-chain/registry-redirected', pfad, 'block', { zeile, text: zeige, grund: 'Checksum comparison is turned off.', detail: `${zeile}: checksumBehavior ignore` });
    } else if (pruef) {
      s.add('supply-chain/registry-redirected', pfad, 'warn', { zeile, text: zeige, grund: 'Differing checksums are accepted silently.', detail: `${zeile}: checksumBehavior` });
    } else if (/^\s*["']?(?:ca|cafile)["']?\s*=/i.test(t) || /["']?(?:unsafeHttpWhitelist|httpsCaFilePath|caFilePath)["']?\s*:/.test(t)) {
      s.add('supply-chain/registry-redirected', pfad, 'warn', { zeile, text: zeige, grund: 'Custom certificate or http exception for registries.', detail: `${zeile}: certificate/http exception` });
    }
  }
}

// ---------------------------------------------------------------- package.json

/** Art einer Versions-Angabe, die an der Registry vorbeigeht (oder null für normale Bereiche, npm:, workspace:). */
export function direktArt(spec, manifestPfad) {
  const s = String(spec).trim();
  if (/^(?:npm|workspace|catalog|patch|exec):/i.test(s)) return null;
  if (/^(?:git\+|git:|github:|gitlab:|bitbucket:|gist:|ssh:)/i.test(s)) return 'git';
  if (/^[\w.-]+@[\w.-]+:(?!\/\/)/.test(s)) return 'git'; // scp-Form git@host:nutzer/repo.git
  if (/^https?:\/\//i.test(s)) return /\.git(?:#|$)/i.test(s) ? 'git' : 'url';
  if (/^(?:file:|link:|portal:)/i.test(s) || /^(?:\.{1,2}\/|\/|~)/.test(s)) {
    const pfad = s.replace(/^(?:file|link|portal):/i, '');
    if (/^(?:\/|~)/.test(pfad)) return 'pfad';
    const ziel = posix.normalize(posix.join(posix.dirname(manifestPfad), pfad));
    return ziel === '..' || ziel.startsWith('../') ? 'pfad' : null;
  }
  if (/^[\w.-]+\/[\w.-]+(?:#\S+)?$/.test(s) && !/^\d/.test(s)) return 'git'; // GitHub-Kurzform nutzer/repo
  return null;
}

const DIREKT_TEXT = { git: 'from a git address', url: 'as an HTTP tarball', pfad: 'from a path outside the repository' };

// ---------------------------------------------------------------- Namensnähe

function teile(n) {
  const m = /^(@[^/]+)\/(.+)$/.exec(n);
  return m ? { scope: m[1], basis: m[2] } : { scope: '', basis: n };
}

function abstandHoechstensEins(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/**
 * Wie nah ist ein neuer Name an einem vorhandenen? Gibt die Art zurück oder null.
 * Absichtlich eng: nur Ersetzung (nicht am ersten Zeichen), Dreher, Trennzeichen, Einfügen/Weglassen mitten im Namen,
 * und ein Scope, der sich in einem Zeichen unterscheidet. Ein Zeichen am Ende (vue/vuex) oder @types/* zählt nicht.
 */
export function namensnaehe(neu, alt) {
  if (neu === alt) return null;
  const a = teile(neu);
  const b = teile(alt);
  if (a.scope === '@types' || b.scope === '@types') return null;
  if (a.scope !== b.scope) {
    return a.scope && b.scope && a.basis === b.basis && abstandHoechstensEins(a.scope.slice(1), b.scope.slice(1)) ? 'different scope' : null;
  }
  const x = a.basis.toLowerCase();
  const y = b.basis.toLowerCase();
  if (Math.min(x.length, y.length) < 4) return null;
  if (x === y) return 'upper/lower case';
  const ohne = (t) => t.replace(/[-_.]/g, '');
  if (ohne(x) === ohne(y)) return 'separators';
  if (x.length === y.length) {
    const diff = [...x].map((c, i) => (c === y[i] ? -1 : i)).filter((i) => i >= 0);
    if (diff.length === 1 && diff[0] > 0) return 'one character';
    if (diff.length === 2 && diff[1] === diff[0] + 1 && x[diff[0]] === y[diff[1]] && x[diff[1]] === y[diff[0]]) return 'swapped characters';
    return null;
  }
  if (Math.abs(x.length - y.length) === 1) {
    const [lang, kurz] = x.length > y.length ? [x, y] : [y, x];
    for (let i = 1; i < lang.length - 1; i++) if (lang.slice(0, i) + lang.slice(i + 1) === kurz) return 'one character more or less';
  }
  return null;
}

// ---------------------------------------------------------------- Hauptprüfung

/**
 * Prüft alle Dateien eines PRs gemeinsam (lock-ohne-manifest und namensnaehe sind dateiübergreifend).
 * `ladeText(datei)` liefert optional den ganzen Kopf-Stand einer package.json (oder null) – ohne ihn wird nur aus den Hunks gelesen.
 * `rcGanz`: Map Datei → alle Zeilen für rc-Dateien, die ganz gelesen wurden (siehe rcBrauchtGanz).
 * Im Scan gibt es keinen Vorher-Stand: dort gilt nur registry-umgebogen.
 */
export async function pruefeLieferkette(dateien, { ladeText = async () => null, rcGanz = new Map(), scan = false } = {}) {
  const s = sammler();
  const hinweise = [];
  const aktiv = dateien.filter((d) => d.status !== 'removed' && !IN_NODE_MODULES.test(d.filename));
  // Fail-closed wie der Rest von pruefeDateien: Was sich nicht lesen lässt, ist ein Befund (warn), kein stilles Durchwinken.
  const unvoll = [];
  const nichtPruefbar = (d, warum) => unvoll.push(befund({ regel: 'check/incomplete', stufe: 'warn', datei: d.filename,
    warum: `Supply chain not checkable: ${warum}`, quelle: 'supply-chain/*: the readers only see the diff' }));

  for (const d of aktiv.filter((x) => RC.test(x.filename))) pruefeRc(d, rcGanz.get(d) || parsePatch(d.patch || '').added, s);
  if (scan) return { befunde: s.befunde(), hinweise };

  // Manifeste: neue und geänderte Abhängigkeiten
  const vorhanden = new Set();
  const neue = [];
  const manifeste = aktiv.filter((d) => MANIFEST_NAMEN.has(dateiname(d.filename)));
  for (const d of manifeste.filter((x) => dateiname(x.filename) === 'package.json')) {
    if (erstDurchNamen(d, dateiname)) nichtPruefbar(d, 'only its new name makes it a package.json, so there is no earlier state to compare with.');
    if (!d.patch) { if (d.status !== 'renamed' || (d.additions || 0) + (d.deletions || 0) > 0) nichtPruefbar(d, 'no diff available, dependencies not compared.'); continue; }
    let kopfText = null;
    try { kopfText = await ladeText(d); } catch { kopfText = null; }
    const a = manifestAenderung(d.patch, { kopfText, hinzugefuegt: d.status === 'added' });
    if (a.unklar) nichtPruefbar(d, `${a.unklar} changed line(s) without a recognisable section (diff context too short).`);
    for (const v of a.vorher.values()) if (ABSCHNITTE.includes(v.abschnitt)) vorhanden.add(v.name);
    for (const e of [...a.neu, ...a.geaendert]) {
      const art = direktArt(e.spec, d.filename);
      if (!art) continue;
      s.add('supply-chain/direct-from-git-or-url', d.filename, 'warn', {
        zeile: e.zeile, text: `"${e.name}": "${schwaerze(e.spec)}"`,
        grund: `Dependency comes ${DIREKT_TEXT[art]} instead of from the registry: no integrity value, and the content can change behind the same reference.`,
        detail: `${e.name} (${e.abschnitt}): ${DIREKT_TEXT[art]}`,
      });
    }
    for (const e of a.neu) if (ABSCHNITTE.includes(e.abschnitt)) neue.push({ ...e, datei: d.filename });
  }
  const neueNamen = new Set(neue.map((e) => e.name));
  for (const e of neue) {
    for (const alt of vorhanden) {
      if (neueNamen.has(alt)) continue;
      const art = namensnaehe(e.name, alt);
      if (!art) continue;
      s.add('supply-chain/similar-name', e.datei, 'warn', { zeile: e.zeile, text: `"${e.name}"`, grund: `New package ${e.name} resembles the existing ${alt} (difference: ${art}).`, detail: `${e.name} ~ ${alt} (${art})` });
      break;
    }
  }

  // Lockfiles
  for (const d of aktiv) {
    const format = lockFormat(d.filename);
    if (!format) continue;
    if (erstDurchNamen(d, lockFormat)) nichtPruefbar(d, 'only its new name makes it a lockfile, so there is no earlier state to compare with.');
    if (!d.patch) { if (d.status !== 'renamed' || (d.additions || 0) > 0) nichtPruefbar(d, 'no diff available (too large?), sources, integrity and install scripts not compared.'); continue; }
    const r = lockAenderung(d.patch, format);
    if (r.unklar) nichtPruefbar(d, `${r.unklar} changed line(s) that cannot be tied to a package (diff context too short or unusual layout).`);
    const neuesLock = d.status === 'added';
    let paketAenderungen = 0;
    for (const { name, vorher: v, nachher: n } of r.paare) {
      if (!n) { paketAenderungen++; continue; }
      if (n.neu || n.geaenderteFelder.size) paketAenderungen++;
      const qn = quelle(n.resolved);
      // Quelle eines bekannten Pakets: yarn-Berry und pnpm schreiben für die Registry gar keine Adresse.
      if (v && n.geaenderteFelder.has('resolved') && n.resolved) {
        const qv = v.resolved == null && format !== 'npm' ? { art: 'registry', host: 'npm' } : quelle(v.resolved);
        if (v.resolved != null || format !== 'npm') {
          if (!(qv.art === 'datei' && qn.art === 'datei') && (qv.art !== qn.art || qv.host !== qn.host)) {
            s.add('supply-chain/source-changed', d.filename, 'block', { zeile: n.zeile, text: name,
              grund: 'An existing package now resolves from a different source.',
              detail: `${name}: ${zeigeQuelle(v.resolved, format)} → ${zeigeQuelle(n.resolved, format)}` });
          }
        }
      }
      // Yarn-Berry-Upgrade (cacheKey wechselt) berechnet jede Prüfsumme neu: dann kein Vergleich.
      if (!r.cacheWechsel && v && v.version && v.version === n.version && v.integrity && n.integrity && v.integrity !== n.integrity && algorithmus(v.integrity) === algorithmus(n.integrity)) {
        s.add('supply-chain/source-changed', d.filename, 'block', { zeile: n.zeile, text: name,
          grund: 'The integrity value changes at the same version: the same name delivers different content.',
          detail: `${name}@${n.version}: integrity changed` });
      }
      if (n.doppelt.size) {
        s.add('supply-chain/source-changed', d.filename, 'block', { zeile: n.zeile, text: name,
          grund: 'A field is listed twice in the same entry. Package managers do not write that. npm uses the last value, and a reader sees the first.',
          detail: `${name}: ${[...n.doppelt].join(', ')} listed twice` });
      }
      // npm kann resolved weglassen, aber nur bei Paketen aus der Registry. Trägt der PR es nach, sind git und http also ein Wechsel der
      // Quelle (block). Ein fremder https-Host kann der schon immer benutzte Mirror sein: Maßstab wie bei einem neuen Paket.
      const nachgetragen = v && format === 'npm' && v.resolved == null && n.geaenderteFelder.has('resolved');
      if ((!v || nachgetragen) && n.resolved) {
        const fremd = qn.art === 'git' || qn.art === 'http' || qn.art === 'unbekannt' || (qn.art === 'registry' && qn.host !== 'npm' && !r.hostsVorher.has(qn.host));
        if (fremd) {
          s.add('supply-chain/source-changed', d.filename, nachgetragen && ['git', 'http'].includes(qn.art) ? 'block' : 'warn', { zeile: n.zeile, text: name,
            grund: v ? 'An existing package that had no address now names one outside the registry used so far.' : 'A new package does not resolve from the registry used so far.',
            detail: `${name}: ${zeigeQuelle(n.resolved, format)}` });
        }
      }
      if (!neuesLock && !r.formatWechsel && n.install && n.geaenderteFelder.has('install') && !(v && v.install)) {
        s.add('supply-chain/install-script', d.filename, 'warn', { zeile: n.zeile, text: name,
          grund: v ? 'An existing package brings an install script in its new version.' : 'A new package brings an install script that runs on every install.',
          detail: `${name}${n.version ? '@' + n.version : ''}: ${v ? 'install script added' : 'new package with an install script'}` });
      }
    }
    // Lockfile ändert Pakete, aber kein Manifest im selben Projektbaum ändert sich.
    const dir = posix.dirname(d.filename);
    const passend = manifeste.some((m) => { const md = posix.dirname(m.filename); return dir === '.' || md === dir || md.startsWith(dir + '/'); });
    if (!neuesLock && paketAenderungen && !passend) {
      s.add('supply-chain/lock-without-manifest', d.filename, 'info', { grund: `The lockfile changes ${paketAenderungen} package ${paketAenderungen === 1 ? 'entry' : 'entries'} while no package.json changes.`, detail: `${paketAenderungen} package ${paketAenderungen === 1 ? 'entry' : 'entries'} changed` });
    }
  }
  return { befunde: [...s.befunde(), ...unvoll], hinweise };
}
