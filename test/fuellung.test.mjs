// appended/padding: Code, den Weißraum aus dem Bild schiebt. Auch dann, wenn die Füllung unterbrochen, auf Zeilen verteilt oder aus Leerzeilen ist.
// Alle Inhalte sind Attrappen aus hilfen.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pruefeDateien } from '../lib/regeln/index.mjs';
import { datei, fuellung, pseudoBlob } from './hilfen.mjs';

const PAD = 'appended/padding';
const finde = async (pfad, zeilen, extra) => (await pruefeDateien([datei(pfad, zeilen, extra)])).befunde.find((b) => b.regel === PAD);
const stufe = async (...x) => (await finde(...x))?.stufe;
const CODE = pseudoBlob(1300); // unter der Grenze von appended/huge-line
const stuecke = (n) => Array.from({ length: Math.ceil(CODE.length / n) }, (_, i) => CODE.slice(i * n, i * n + n));
// Druckbar, hohe Entropie, kein bekanntes Token.
const OHNE_TOKEN = Array.from({ length: 300 }, (_, i) => String.fromCharCode(33 + ((i * 37) % 90))).join('');

test('Füllung, in die andere Zeichen gestreut sind → block, wie am Stück', async () => {
  for (const [was, dazwischen, laenge] of [['Kommentar', '/**/', 110], ['Semikolon', ';', 110], ['längerer Kommentar', '/* ------------------ */', 110], ['kurze Stücke', '/**/', 39], ['nach einer Einrückung', '/**/', 119]]) {
    const zeile = (was === 'nach einer Einrückung' ? '' : '};') + (fuellung(laenge) + dazwischen).repeat(8) + CODE;
    for (const pfad of ['postcss.config.mjs', 'src/index.js']) assert.equal(await stufe(pfad, [zeile]), 'block', `${was}: ${pfad}`);
  }
  const b = await finde('a.js', ['x;' + fuellung(110) + '/**/' + fuellung(110) + CODE]);
  assert.match(b.warum, /^Code hidden behind 220 whitespace characters inside a line \(/, 'gezählt wird nur der Weißraum');
  // Ohne Token zählt wie bisher die Entropie.
  assert.equal(await stufe('a.js', ['x;' + (fuellung(110) + '/**/').repeat(3) + OHNE_TOKEN]), 'warn');
});

test('Viele Leerzeilen vor einer langen Zeile zählen wie Weißraum am Zeilenanfang', async () => {
  assert.equal(await stufe('next.config.mjs', ['export default {};', ...Array(500).fill(''), CODE]), 'block');
  assert.equal(await stufe('next.config.mjs', ['export default {};', ...Array(40).fill(fuellung(10)), CODE]), 'block', 'Leerzeilen mit Leerzeichen');
  assert.match((await finde('a.js', [...Array(300).fill(''), CODE])).warum, /300 empty lines included/);
  assert.equal(await stufe('a.js', [...Array(30).fill(''), CODE]), undefined, 'ein paar Leerzeilen sind normal');
  // Die Leerzeilen müssen direkt davor stehen, nicht in einem anderen Abschnitt des Diffs.
  const patch = ['@@ -1,0 +1,300 @@', ...Array(300).fill('+'), '@@ -900,0 +1200 @@', '+' + CODE].join('\n');
  assert.equal(await stufe('a.js', [], { patch, additions: 301 }), undefined);
});

test('Code in kurzen Stücken, jedes hinter eigener Füllung → block; ohne Token oder zu wenig Code → nichts', async () => {
  const vorn = stuecke(120).map((s) => fuellung(500) + s);
  const innen = stuecke(120).map((s) => ';' + fuellung(300) + s);
  for (const zeilen of [vorn, innen, vorn.flatMap((z) => [z, 'const a = 1;'])]) assert.equal(await stufe('eslint.config.mjs', zeilen), 'block');
  assert.match((await finde('a.js', innen)).warum, /^Code spread over 11 lines, each one pushed out of view by whitespace \(/);
  const kommentare = Array.from({ length: 20 }, (_, i) => `const wert${i} = ${i};${fuellung(150)}// Kommentar rechts außen, Zeile ${i}`);
  assert.equal(await stufe('src/a.js', kommentare), undefined);
  assert.equal(await stufe('src/a.js', ['a: 1,' + fuellung(130) + '// fetch(x)', 'b: 2,' + fuellung(130) + '// fetch(y)']), undefined);
});

test('Füllung zählt in jeder Textdatei mit Diff; in Prosa und Daten höchstens warn und nur mit Token', async () => {
  const mit = '#' + fuellung(500) + CODE;
  const ohne = '#' + fuellung(500) + OHNE_TOKEN;
  for (const pfad of ['.husky/pre-commit', '.githooks/post-checkout', 'Makefile', 'Dockerfile', 'build.rs', 'build.gradle', 'init.lua', 'main.go', '.envrc']) {
    assert.equal(await stufe(pfad, [mit]), 'block', pfad);
    assert.equal(await stufe(pfad, [ohne]), 'warn', pfad);
  }
  for (const pfad of ['README.md', 'docs/seite.mdx', 'notes.txt', 'daten.csv', 'logo.svg']) {
    assert.equal(await stufe(pfad, [mit]), 'warn', pfad);
    assert.equal(await stufe(pfad, [ohne]), undefined, pfad);
  }
  // Die übrigen Regeln dieser Familie bleiben bei Code: Eine lange Zeile ist in einer Textdatei normal.
  assert.deepEqual((await pruefeDateien([datei('notes.txt', [pseudoBlob(5000), "global.o='5-3-235-du'"])])).befunde, []);
});

test('In gebauten Dateien zählt nur Weißraum am Stück: Ein Kasten aus Zeichen in einem einzeiligen Bündel ist keine Füllung', async () => {
  const kasten = 'console.log("' + ('│' + ' '.repeat(60) + '│\\n').repeat(12) + 'fertig");' + CODE;
  for (const pfad of ['dist/cli.js', 'bin/cli.min.js']) {
    assert.equal(await stufe(pfad, [kasten]), undefined, pfad);
    assert.equal(await stufe(pfad, ['};' + fuellung(500) + CODE]), 'block', pfad);
  }
});

test('Normale Lücken bleiben ohne Befund', async () => {
  const breit = (a, b) => `| \`${a}\`${fuellung(160)}| ${b.padEnd(180)} |`;
  const faelle = {
    'docs/api.mdx': [breit('split', 'Splits the text at `sep`, like `text.split(sep)`.'), breit('join', 'Joins the parts again.')],
    'src/spalten.js': Array.from({ length: 30 }, (_, i) => `  { name: 'n${i}',${fuellung(30)}wert: ${i},${fuellung(30)}text: 'require(x)',${fuellung(30)}ende: true },`),
    'src/tief.js': [fuellung(180) + 'return liste.map((x) => x.split(",").join(";")).filter(Boolean).map((x) => require(x));'.repeat(3)],
  };
  for (const [pfad, zeilen] of Object.entries(faelle)) assert.equal(await stufe(pfad, zeilen), undefined, pfad);
});

test('Präparierte Riesenzeilen kosten nur lineare Zeit', async () => {
  const MB = 1024 * 1024;
  const von = process.cpuUsage();
  for (const s of [' ;', '   /**/', ' '.repeat(119) + 'x'.repeat(60), '\u00a0x', 'x  ', ' ']) await stufe('a.js', [s.repeat(3 * MB / s.length)]);
  await stufe('a.js', Array(300_000).fill(' '.repeat(5)));
  const { user, system } = process.cpuUsage(von);
  assert.ok((user + system) / 1e6 < 10, `${(user + system) / 1e6} s Rechenzeit`);
});
