# Contributing

Issues and pull requests are welcome, in English or German. A way around the gate belongs in a [private report](SECURITY.md).

## Setup

You need git and Node 20 or newer. There is nothing to install.

```sh
npm test            # all unit tests, about a minute
npm run selftest    # every rule against the test cases in korpus/
```

## Changing a rule

1. Add a bad case to `korpus/boese/` that the rule misses today, and a good case to `korpus/gut/` that is easy to confuse with it. Copy an existing folder; the format is described [here](docs/COMMAND-LINE.md#selftest-hit-rate-and-false-alarms-per-rule). Rebuild only the shape, with an inert placeholder. `npm test` rejects execution calls, real addresses and encoded text.
2. Change the rule in `lib/regeln/`.
3. Describe it in [docs/RULES.md](docs/RULES.md), including what it does not cover, and create the metrics again: `node bin/schleuse.mjs selftest --format md --date <today> > docs/METRICS.md`. Tests check both.
4. A new rule starts as `warn`. `node scripts/feldtest.mjs run --check` shows whether it reports ordinary pull requests.

What does not fit: dependencies (there are none, on purpose), anything that checks out, installs or runs code from a PR, and a general malware scanner. Schleuse looks for shapes it can explain.

## The code speaks German

Everything Schleuse prints and the pages in `docs/` are English, except four old planning notes (`docs/plan-*.md`). Names and comments in the code, test titles and the descriptions of the cases are German. English comments in a contribution are fine. The words you meet most:

| In the code | Means |
|---|---|
| `pruefe…`, `befund`, `stufe`, `regel` | check, finding, level, rule |
| `datei`, `zeile`, `auszug`, `warum`, `quelle` | file, line, excerpt, why, source |
| `kopf`, `vorher`, `ganz` | the state with the PR, the state before it, the whole file |
| `anhang`, `fuellung`, `riesenzeile` | appended code, padding, huge line |
| `tarnung`, `lieferkette`, `projekt` | disguise, supply chain, project |
| `hilfen`, `leser`, `bericht` | helpers, parser, report |
| `schwelle`, `ausnahme`, `geschuetzt` | threshold, exception, protected |
| `ungelesen`, `unvoll` | not read, incomplete |
| `fall`, `boese`, `gut`, `erwartet`, `bekannt` | case, bad, good, expected, known deviation |
