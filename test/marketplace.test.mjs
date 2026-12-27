// Was der GitHub Marketplace an action.yml verlangt, soweit es ohne GitHub prüfbar ist.
// Ob der Name frei ist, zeigt erst das Release-Formular auf GitHub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, access } from 'node:fs/promises';

const wurzel = new URL('../', import.meta.url);
const text = await readFile(new URL('action.yml', wurzel), 'utf8');
/** Wert eines einfach gequoteten Felds; `einzug` = Leerzeichen davor. */
const feld = (name, einzug = 0) => text.match(new RegExp(`^ {${einzug}}${name}: '([^']*)'$`, 'm'))?.[1];

test('action.yml: Name und kurze Beschreibung', () => {
  assert.equal(feld('name'), 'Schleuse PR Airlock');
  // Unter 125 Zeichen: steht nicht in GitHubs Doku, wird aber beim Veröffentlichen verlangt (matlab-actions/run-command#12).
  const beschreibung = feld('description');
  assert.ok(beschreibung && beschreibung.length < 125, `${beschreibung?.length} Zeichen`);
});

test('action.yml: Branding mit erlaubter Farbe und Symbol', () => {
  assert.equal(feld('icon', 2), 'shield');
  assert.ok(['white', 'black', 'yellow', 'blue', 'green', 'orange', 'red', 'purple', 'gray-dark'].includes(feld('color', 2)));
});

test('genau eine Metadaten-Datei im Stamm, und ihr Einstieg existiert', async () => {
  const stamm = await readdir(wurzel);
  assert.deepEqual(stamm.filter((n) => /^action\.ya?ml$/.test(n)), ['action.yml']);
  await access(new URL(feld('main', 2), wurzel));
});

test('Änderungsliste hat einen Abschnitt für die Version aus package.json', async () => {
  const { version } = JSON.parse(await readFile(new URL('package.json', wurzel), 'utf8'));
  const zeilen = (await readFile(new URL('CHANGELOG.md', wurzel), 'utf8')).split(/\r?\n/);
  assert.ok(zeilen.includes(`## ${version}`), `CHANGELOG.md: Abschnitt ${version} fehlt`);
});
