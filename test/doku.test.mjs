// README und docs/: Jeder Verweis geht auf, jede Regel ist beschrieben, und die Zahlen stimmen mit den gespeicherten Ergebnissen überein.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, access } from 'node:fs/promises';
import { REGELN } from '../lib/regeln/index.mjs';
import { ORT, apiErgebnis, tabelle } from '../scripts/feldtest.mjs';

const wurzel = new URL('../', import.meta.url);
const lies = (f) => readFile(new URL(f, wurzel), 'utf8');
const seiten = [...(await readdir(wurzel)).filter((f) => f.endsWith('.md')), ...(await readdir(new URL('docs/', wurzel))).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)];
const ohneBloecke = (t) => t.replace(/^(```)[^\n]*\n[\s\S]*?^\1$/gm, '');

// So baut GitHub die Sprungmarke einer Überschrift: klein, Satzzeichen weg, Leerzeichen zu Bindestrichen.
const marke = (titel) => titel.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');
const titel = (t) => [...ohneBloecke(t).matchAll(/^#{1,6} (.+)$/gm)].map((m) => m[1]);
const marken = (t) => [...titel(t).map(marke), ...[...t.matchAll(/<a id="([^"]+)"/g)].map((m) => m[1])];

test('Doku: jeder Verweis im Repo trifft eine Datei und, falls angegeben, eine Überschrift', async () => {
  let gezaehlt = 0;
  for (const seite of seiten) {
    for (const [, ziel] of ohneBloecke(await lies(seite)).matchAll(/\]\((?!https?:|mailto:)([^)\s]+)\)/g)) {
      const [pfad, sprung] = ziel.split('#');
      const adresse = pfad ? new URL(pfad, new URL(seite, wurzel)) : new URL(seite, wurzel);
      await assert.doesNotReject(access(adresse), `${seite}: ${ziel}`);
      if (sprung !== undefined) assert.ok(marken(await readFile(adresse, 'utf8')).includes(sprung), `${seite}: ${ziel} (Überschrift fehlt)`);
      gezaehlt++;
    }
  }
  assert.ok(gezaehlt > 60, `nur ${gezaehlt} Verweise gefunden`);
});

test('Doku: jede Regel steht in der Tabelle des README und hat einen Abschnitt in docs/RULES.md', async () => {
  const zeilen = (await lies('README.md')).split('\n').filter((z) => z.startsWith('| [`')).join('\n');
  const abschnitte = titel(await lies('docs/RULES.md')).join('\n');
  for (const id of [...REGELN.map((r) => r.id), 'config/changed', 'config/invalid']) {
    const name = id.startsWith('marker/') ? 'marker/*' : id; // die Marker teilen sich eine Zeile
    assert.ok(zeilen.includes(`\`${name}\``), `README: ${id}`);
    assert.ok(abschnitte.includes(`\`${name}\``), `docs/RULES.md: ${id}`);
  }
});

test('README: Zahlen des Feldtests wie in den gespeicherten Daten, alte Sprungmarke bleibt', async () => {
  const [m, e, a] = await Promise.all([ORT.manifest, ORT.ergebnis, ORT.api].map(async (f) => JSON.parse(await readFile(f, 'utf8'))));
  const g = tabelle(m.prs, apiErgebnis(e, a)).at(-1);
  const readme = await lies('README.md');
  assert.ok(readme.includes(`| ${g.prs} | ${g.files} | ${g.block} | ${g.warn} | ${g.info} | ${g.clean} |`), 'Tabelle');
  assert.ok(readme.includes(`**${g.prs} merged pull requests** of five large projects: ${g.block} was blocked wrongly, ${g.warn} got a warning, ${g.clean} had no finding at all`), 'Satz am Anfang');
  assert.ok(readme.includes('<a id="field-test-2026-11-01"></a>'), 'das Portfolio verlinkt diese Marke');
});

test('Beispiel-Workflows: laufen auch nach einem Wechsel des Ziel-Branches, und kein if: überspringt den Lauf', async () => {
  const beispiele = [await lies('examples/schleuse.yml'), await lies('examples/schleuse-pull-request.yml'), /```yaml\n([\s\S]*?)```/.exec(await lies('README.md'))[1]];
  for (const text of beispiele) {
    const zeilen = text.split('\n').filter((z) => !/^\s*#/.test(z));
    assert.ok(zeilen.some((z) => /^    types: \[opened, synchronize, reopened, edited\]/.test(z)), text.slice(0, 80));
    assert.ok(!zeilen.some((z) => /^\s*(?:- )?if\s*:/.test(z)), 'GitHub zählt einen übersprungenen Job als bestanden');
  }
});

test('CONTRIBUTING.md: jedes deutsche Wort der Liste kommt im Code vor', async () => {
  const quellen = (await readdir(new URL('lib/', wurzel), { recursive: true })).filter((f) => f.endsWith('.mjs')).map((f) => `lib/${f}`);
  const code = (await Promise.all(quellen.map(lies))).join('\n') + quellen.join('\n');
  const worte = (await lies('CONTRIBUTING.md')).split('\n').filter((z) => z.startsWith('| `')).flatMap((z) => [...z.split('|')[1].matchAll(/`([a-z]+)…?`/g)].map((m) => m[1]));
  assert.ok(worte.length > 25);
  for (const w of worte) assert.match(code, new RegExp(`\\b${w}`), w);
});

test('Bild im README: dieselben Zahlen wie in der Beispielausgabe, nichts Aktives, nichts von außen', async () => {
  const bild = await lies('docs/hidden-code.svg');
  const readme = await lies('README.md');
  const beispiel = /BLOCK appended\/padding {2}(\S+):(\d+)\n\s+Code hidden behind (\d+) whitespace characters/.exec(readme);
  assert.ok(beispiel, 'Beispielausgabe im README');
  assert.ok(bild.includes(`${beispiel[1]}:${beispiel[2]}`) && bild.includes(`>${beispiel[3]} spaces<`));
  assert.doesNotMatch(bild.replace('http://www.w3.org/2000/svg', ''), /<script|<foreignObject|<image|href|https?:|\bon\w+=|@import|url\(/i);
});
