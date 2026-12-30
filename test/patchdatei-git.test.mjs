// Was git aus einem Patch liest, muss `schleuse patch` auch sehen oder ablehnen (#13). Nur Köpfe und Attrappen, kein lauffähiger Code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { zerlegePatch, pruefePatch } from '../lib/patchdatei.mjs';
import { gitUmgebung } from '../lib/git.mjs';

const SHA = 'a'.repeat(40);
const zeilen = (...z) => z.join('\n') + '\n';
const neu = (pfad, ...inhalt) => zeilen(`diff --git a/${pfad} b/${pfad}`, 'new file mode 100644', 'index 0000000..1111111', '--- /dev/null', `+++ b/${pfad}`, `@@ -0,0 +1,${inhalt.length} @@`, ...inhalt.map((z) => '+' + z));
const mail = (nr, kopf, rumpf) => zeilen(`From ${SHA} Mon Sep 17 00:00:00 2001`, 'From: A <a@example.invalid>', `Subject: [PATCH ${nr}] x`, ...kopf, '', '') + rumpf + zeilen('-- ', '2.43.0', '');
const MODUS = ['diff --git a/foo b/foo', 'old mode 100644', 'new mode 100755'];
const lehntAb = (text, muster, wo = text) => assert.throws(() => zerlegePatch(Buffer.from(text)), muster, String(wo).slice(0, 200));

test('Kopfzeilen hinter einem Abschnitt, die git noch dazuzählt, werden nie übergangen', () => {
  for (const [von, nach] of [['rename old docs/x.txt', 'rename new e.yml'], ['rename from docs/a\u2028.txt', 'rename to e\u2028.yml'], ['rename from docs/x.txt\r', 'rename to e.yml\r'], ['copy from docs/x.txt', 'copy to e.yml'], ['old mode 100644', 'new mode 100644']]) lehntAb(zeilen(...MODUS, von, nach), /Patch line/);
  lehntAb(mail('1/1', [], zeilen(...MODUS, '--BB', '', 'rename from docs/x.txt', 'rename to e.yml')), /outside a file header/);
  assert.equal(zerlegePatch(Buffer.from(zeilen(...MODUS))).dateien.length, 1);
});

test('Widersprüchliche Modi und Arten in einem Kopf: Fehler', () => {
  const mit = (...kopf) => zeilen('diff --git a/e.yml b/e.yml', ...kopf, '--- /dev/null', '+++ b/e.yml', '@@ -0,0 +1 @@', '+x');
  for (const kopf of [['new file mode 120000', 'new mode 100644', 'index 0..1'], ['new file mode 100644', 'index 0..1 120000'], ['new file mode 100644', 'old mode 120000'], ['new file mode 100644', 'deleted file mode 100644'], ['new file mode 100644', 'copy from e.yml', 'copy to e.yml']]) lehntAb(mit(...kopf), /contradict/, kopf);
  const da = (...kopf) => zeilen('diff --git a/e.yml b/e.yml', ...kopf, '--- a/e.yml', '+++ b/e.yml', '@@ -1 +1 @@', '-a', '+b');
  for (const kopf of [['index 1..2 120000', 'old mode 100644'], ['index 1..2 120000', 'old mode 100644', 'new mode 100644'], ['old mode 100644', 'index 1..2']]) lehntAb(da(...kopf), /contradict/, kopf);
  lehntAb(zeilen('diff --git a/l b/l', 'new file mode 120000', 'index 0..1', '--- /dev/null', '+++ b/l', '@@ -0,0 +1,2 @@', '+a', '+b'), /symlink/);
});

test('Namen, die git anders liest als sie dastehen: Fehler', () => {
  lehntAb(neu('x', 'a').replaceAll('a/x', '"a/t.json\\000.txt"').replaceAll('b/x', '"b/t.json\\000.txt"'), /file name/);
  for (const ziel of ['.github//workflows/e.yml', '/e.yml', './e.yml', 'a/../e.yml', 'a/']) lehntAb(zeilen(`diff --git a/x.yml b/${ziel}`, 'similarity index 100%', 'rename from x.yml', `rename to ${ziel}`), /file name/, ziel);
});

test('Mails, die git erst dekodiert: Fehler, auch mit CRLF oder umgebrochenem Kopf', () => {
  const erste = mail('1/2', [], neu('ok.txt', 'a'));
  for (const kopf of [['Content-Transfer-Encoding: base64\r'], ['Content-Transfer-Encoding: 7bit', ' base64'], ['content-transfer-encoding:', '\tquoted-printable'], ['Content-Type: text/plain; format=flowed'], ['Content-Type: text/plain;', ' charset=UTF-7'], ['Content-Type: text/plain; charset*0=UTF-7']]) lehntAb(erste + mail('2/2', kopf, neu('b.txt', 'b')), /encoded/, kopf);
  const gut = erste + mail('2/2', ['MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: 8bit'], neu('b.txt', 'ä'));
  assert.equal(zerlegePatch(Buffer.from(gut)).dateien.length, 2);
});

test('Mail aus mehreren Teilen, Leerraum vor dem ersten Kopf, überlanger Kopf: Fehler', () => {
  const zwei = mail('2/2', [], neu('ok.txt', 'a'));
  for (const kopf of ['Content-Type: multipart/mixed; boundary="BB"', 'Content-Type: multipart/mixed;\n boundary="-"', 'Content-Type: text/plain; boundary=x']) lehntAb(mail('1/2', [kopf], neu('a.txt', 'a')) + zwei, /several parts/, kopf);
  const kopf = zeilen('From: A <a@example.invalid>', 'Subject: [PATCH 1/2] x', '', 'ZGlmZg==', '');
  for (const vorn of ['', ' ', '\n \t']) lehntAb(`${vorn}Content-Transfer-Encoding: base64\n${kopf}${zwei}`, /encoded/, JSON.stringify(vorn));
  assert.match(zerlegePatch(Buffer.from(kopf + zwei)).hinweise.join(), /1 mail\(s\) without a diff/);
  const start = Date.now();
  lehntAb('Content-Type: ' + 'charset'.repeat(200000) + '\n' + zwei, /too long/);
  assert.ok(Date.now() - start < 2000);
});

test('NUL-Byte in einem Hunk: nicht lesbar, also wie eine Binärdatei', async () => {
  const r = await pruefePatch(Buffer.from(neu('a.js', 'x\0y') + neu('b.dat', '\0')));
  assert.deepEqual(r.befunde.map((b) => [b.regel, b.stufe, b.datei]), [['check/incomplete', 'block', 'a.js']]);
  assert.match(r.meta.hinweise.join(), /1 file\(s\) without a diff .*b\.dat/);
});

test('Unvollständige Reihe: mehrere Mails → Fehler, eine einzelne → Hinweis; Mail ohne Diff → Fehler oder Hinweis', async () => {
  const [a, b, c] = ['1/3', '2/3', '3/3'].map((n, i) => mail(n, [], neu(`${i}.txt`, 'a')));
  assert.equal(zerlegePatch(Buffer.from(a + b + c)).dateien.length, 3);
  assert.equal(zerlegePatch(Buffer.from(mail('0/3', [], 'Text\n') + a + b + c)).dateien.length, 3);
  lehntAb(a + b, /patch 2 of 3/);
  assert.match((await pruefePatch(Buffer.from(a))).meta.hinweise.join(), /patch 1 of 3/);
  assert.match((await pruefePatch(Buffer.from(c))).meta.hinweise.join(), /starts with patch 3 of 3/);
  assert.deepEqual((await pruefePatch(Buffer.from(a + b + c))).meta.hinweise, []);
  const kernel = mail('3/3', [], zeilen(`commit ${SHA} upstream.`, '') + neu('d.txt', 'a'));
  assert.deepEqual((await pruefePatch(Buffer.from(a + b + kernel))).meta.hinweise, []);
  lehntAb(a + b + kernel.split('\n').slice(0, 6).join('\n'), /no diff/);
  const nur = c.split('\n').slice(0, 3).join('\n');
  for (const rest of [nur, nur + '\n\n---\n', mail('3/3', [], '---\nText\n')]) lehntAb(a + b + rest, /no diff/);
  assert.match((await pruefePatch(Buffer.from(a + mail('2/3', [], '') + c))).meta.hinweise.join(), /1 mail\(s\) without a diff/, 'leerer Commit');
  lehntAb('Submodule x aaaaaaa..bbbbbbb:\nText\n', /No git diff/);
});

test('Zitierte Übersicht in der Commit-Nachricht und leere Kontextzeilen ohne Leerzeichen sind in Ordnung', () => {
  const text = mail('1/1', [], zeilen('---', ' 3 files changed, 4 insertions(+)', '---', ' 1 file changed, 1 insertion(+)', '') + zeilen('diff --git a/a b/a', 'index 1..2 100644', '--- a/a', '+++ b/a', '@@ -1,2 +1,3 @@', '', '+x', ''));
  assert.equal(zerlegePatch(Buffer.from(text)).dateien[0].patch, '@@ -1,2 +1,3 @@\n \n+x\n ');
});

test('Nur der Modus von .schleuse.json ändert sich: kein config/changed', async () => {
  assert.deepEqual((await pruefePatch(Buffer.from(zeilen(...MODUS).replaceAll('foo', '.schleuse.json')))).befunde, []);
});

test('Sehr viele Abschnitte: Grenze mit Befund; lange Zeilen bremsen nicht', async () => {
  const viele = Array.from({ length: 5001 }, (_, i) => zeilen(...MODUS).replaceAll('foo', `f${i}`)).join('');
  assert.deepEqual((await pruefePatch(Buffer.from(viele))).befunde.map((b) => [b.regel, b.stufe, b.datei]), [['check/incomplete', 'block', '(PR)']]);
  const start = Date.now();
  zerlegePatch(Buffer.from('Submodule x' + ' aaaaaaa..bbbbbbb ('.repeat(100000) + 'x\n' + neu('a', 'b')));
  assert.ok(Date.now() - start < 2000);
});

test('Gegenprobe mit git: Kopfzeilen in zufälliger Mischung; nimmt der Leser an, sieht git dieselben Dateien', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'schleuse-t-'));
  const teile = ['old mode 100644', 'new mode 100755', 'new mode 100644', 'new file mode 100644', 'new file mode 120000', 'deleted file mode 100644', 'index 0..1', 'index 1..2 100644', 'index 1..2 120000', 'similarity index 100%', 'rename from a', 'rename to b', 'rename old a', 'rename new b', 'copy from a', 'copy to b', ''];
  let s = 5; const zufall = (n) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * n); };
  let beide = 0;
  try {
    for (let i = 0; i < 4000; i++) {
      const text = zeilen(zufall(2) ? 'diff --git a/a b/b' : 'diff --git a/a b/a', ...Array.from({ length: 1 + zufall(4) }, () => teile[zufall(teile.length)]));
      let wir; try { wir = zerlegePatch(Buffer.from(text)); } catch { continue; }
      let sie; try { sie = execFileSync('git', ['apply', '--numstat', '-z', '-'], { cwd: dir, env: gitUmgebung(), input: text, stdio: ['pipe', 'pipe', 'ignore'] }).toString(); } catch { continue; }
      beide++;
      assert.deepEqual(sie.split('\0').filter(Boolean).map((z) => z.split('\t').pop()), [...wir.dateien, ...wir.ungelesen].map((d) => d.filename), text);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.ok(beide >= 5, `nur ${beide} Vergleiche`);
});
