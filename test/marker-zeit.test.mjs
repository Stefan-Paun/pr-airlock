// Eine einzige präparierte Zeile darf die Marker-Regeln nicht minutenlang beschäftigen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MARKER, pruefeMarker } from '../lib/regeln/marker.mjs';

const PUSH = 'git push -uf origin ';
const MB = 1024 * 1024;
// Rechenzeit statt Uhrzeit, damit fremde Last den Test nicht rot macht.
const sekunden = (f) => { const t = process.cpuUsage(); f(); const { user, system } = process.cpuUsage(t); return (user + system) / 1e6; };

test('Marker-Regexe: wiederholte Anfänge in einer Zeile von 1 MB kosten keine quadratische Zeit', () => {
  const stuecke = [PUSH, '--no-verify git push -uf origin', 'global.i = ', "global.i='A1-", "('", "('a", '( ', 'global', 'temp_auto_push.', 'api.trongrid.io/v1/accounts/T', '0x', 'A'];
  for (const stueck of stuecke) {
    // Mit wachsender Länge, damit ein Rückfall nach Sekunden auffällt und nicht erst nach Minuten.
    for (const n of [MB / 16, MB / 4, MB]) {
      const text = stueck.repeat(Math.ceil(n / stueck.length));
      for (const m of MARKER) for (const art of ['regex', 'nur']) {
        if (!m[art]) continue;
        const s = sekunden(() => m[art].test(text));
        assert.ok(s < 1, `${m.id} (${art}) mit ${JSON.stringify(stueck)}, ${n} Zeichen: ${s} s Rechenzeit`);
      }
    }
  }
});

test('marker/polinrider-propagation: Abstand bis --no-verify bleibt beliebig, aber in derselben Zeile', () => {
  const trifft = (...zeilen) => pruefeMarker({ filename: 'a.sh' }, zeilen.map((text, i) => ({ zeile: i + 1, text }))).some((b) => b.regel === 'marker/polinrider-propagation');
  assert.ok(trifft('git push -uf origin main --no-verify'));
  assert.ok(trifft(PUSH + 'x'.repeat(5 * MB) + ' --no-verify'), 'auch weit dahinter');
  assert.ok(trifft(PUSH + 'a && ' + PUSH + 'b --no-verify'), 'zwei Anfänge in einer Zeile');
  assert.ok(!trifft('git push -uf origin main'));
  assert.ok(!trifft('--no-verify ' + PUSH + 'main'));
  assert.ok(!trifft(PUSH + 'main', 'git commit --no-verify'), 'nicht über das Zeilenende hinweg');
});
