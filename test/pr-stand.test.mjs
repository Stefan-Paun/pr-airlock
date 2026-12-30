// Ein Ergebnis gilt für genau einen Stand des PRs: Kopf, Dateiliste und Basis gehören zusammen (#10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pruefePr } from '../lib/pruefung.mjs';
import { toConsole } from '../lib/bericht/konsole.mjs';
import { datei, fuellung, pseudoBlob } from './hilfen.mjs';

const [A, B, C, D] = ['a', 'b', 'c', 'd'].map((z) => z.repeat(40));
const [X, Y, Z] = ['1', '2', '3'].map((z) => z.repeat(40));
const HARMLOS = [datei('README.md', ['hallo'])];
const BOESE = [datei('postcss.config.mjs', ['export default config;' + fuellung(507) + pseudoBlob(5200)])];
const REF = { owner: 'o', repo: 'r', nummer: 1 };

/** `staende`: [Kopf, Basis] je Abruf des PRs, der letzte gilt weiter. `dateien(n)`: Liste beim n-ten Lesen, `konfig`: Text je Basis-SHA. */
function attrappe(staende, { dateien = () => HARMLOS, konfig = {} } = {}) {
  const aufrufe = [];
  let prs = 0; let listen = 0;
  return {
    aufrufe,
    pr: async () => {
      aufrufe.push('pr');
      const [kopf, basis] = staende[Math.min(prs++, staende.length - 1)];
      return { title: 't', user: { login: 'u' }, head: { sha: kopf, repo: { full_name: 'x/r' } }, base: { sha: basis, repo: { full_name: 'o/r' } } };
    },
    prDateien: async () => { aufrufe.push('dateien'); return dateien(++listen); },
    dateiAn: async (o, r, pfad, sha) => { aufrufe.push(`konfig ${sha}`); return konfig[sha] == null ? null : Buffer.from(konfig[sha]); },
    blobBytes: async () => null,
  };
}
const unvollstaendig = (r) => r.befunde.map((b) => [b.regel, b.stufe, b.datei]);
const NUR_BLOCK = [['check/incomplete', 'block', '(PR)']];

test('stabiler Stand: genau eine zusätzliche Anfrage', async () => {
  const gh = attrappe([[A, X]]);
  const r = await pruefePr(gh, REF);
  assert.deepEqual(gh.aufrufe, ['pr', 'dateien', 'pr', `konfig ${X}`]);
  assert.deepEqual([r.befunde, r.meta.headSha], [[], A]);
});

test('ein Wechsel des Kopfs: ein Neustart, Ergebnis und headSha gehören zum neuen Stand', async () => {
  for (const [erst, dann, regeln] of [[HARMLOS, BOESE, ['appended/padding']], [BOESE, HARMLOS, []]]) {
    const gh = attrappe([[A, X], [B, X]], { dateien: (n) => (n === 1 ? erst : dann) });
    const zeilen = [];
    const r = await pruefePr(gh, REF, { log: (z) => zeilen.push(z) });
    assert.equal(r.meta.headSha, B);
    assert.deepEqual(r.befunde.map((b) => b.regel), regeln);
    assert.equal(gh.aufrufe.filter((a) => a === 'dateien').length, 2);
    assert.ok(zeilen.some((z) => /starting again/.test(z)));
  }
});

test('dauernder Wechsel: nach einem Neustart ein Befund block, kein Urteil über die Dateien', async () => {
  const gh = attrappe([[A, X], [B, X], [C, X], [D, X]], { dateien: () => BOESE });
  const r = await pruefePr(gh, REF, { eingaben: { failOn: 'block' } });
  assert.deepEqual(unvollstaendig(r), NUR_BLOCK);
  assert.match(r.befunde[0].warum, /kept changing/);
  assert.equal(gh.aufrufe.filter((a) => a === 'dateien').length, 2);
  assert.equal(r.meta.headSha, undefined, 'kein Commit, für den das Ergebnis gilt');
  assert.match(toConsole(r, { farben: false }), /0 files checked[\s\S]*NOT passed/);
});

test('head.sha fehlt oder ist keine SHA, beim ersten oder zweiten Lesen: block ohne Neustart', async () => {
  for (const kopf of [undefined, null, '', 'abc1234', 'A'.repeat(40), 'a'.repeat(41), `${A}\n`]) {
    for (const staende of [[[kopf, X]], [[A, X], [kopf, X]]]) {
      const gh = attrappe(staende);
      const r = await pruefePr(gh, REF);
      assert.deepEqual(unvollstaendig(r), NUR_BLOCK, JSON.stringify(staende));
      assert.match(r.befunde[0].warum, /did not name/);
      assert.ok(gh.aufrufe.filter((a) => a === 'dateien').length <= 1);
      assert.equal(r.meta.headSha, undefined);
    }
  }
});

test('Wechsel nur der Basis: die Konfiguration der neuen Basis gilt', async () => {
  const konfig = { [X]: '{"version":1,"rules":{"autostart/npm-lifecycle":"off"}}', [Y]: '{"version":1,"rules":{"autostart/npm-lifecycle":"block"}}' };
  const gh = attrappe([[A, X], [A, Y]], { konfig, dateien: () => [datei('package.json', ['  "postinstall": "node x.js",'])] });
  const r = await pruefePr(gh, REF);
  assert.deepEqual(gh.aufrufe.filter((a) => a.startsWith('konfig')), [`konfig ${Y}`]);
  assert.equal(r.befunde.find((b) => b.regel === 'autostart/npm-lifecycle')?.stufe, 'block');
  assert.equal(r.meta.headSha, A);
  const dauernd = await pruefePr(attrappe([[A, X], [A, Y], [A, Y], [A, Z]]), REF);
  assert.deepEqual(unvollstaendig(dauernd), NUR_BLOCK);
});

test('Lauf für einen festen Commit (Action): neuer Push beendet ihn, ein Wechsel der Basis startet neu', async () => {
  await assert.rejects(pruefePr(attrappe([[A, X], [B, X]]), { ...REF, headSha: A }), /changed from commit aaaaaaa to bbbbbbb/);
  const r = await pruefePr(attrappe([[A, X], [A, Y]]), { ...REF, headSha: A });
  assert.deepEqual([r.befunde, r.meta.headSha], [[], A]);
});
