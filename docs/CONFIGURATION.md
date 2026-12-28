# Configuration: `.schleuse.json`

A project can tune the gate with a `.schleuse.json` in the repository root (example: [`examples/schleuse.json`](../examples/schleuse.json)). Without the file the defaults apply. Validate it with `node bin/schleuse.mjs config check [file]`, see what is in effect with `config show [file]` (`--base <ref>` reads it from the merge-base instead of the working tree).

```json
{
  "version": 1,
  "rules": { "autostart/pipe-to-shell": "info", "disguise/*": "warn" },
  "exceptions": [{ "path": "test/fixtures/**", "rule": "appended/huge-line", "reason": "synthetic test data" }],
  "thresholds": { "hugeLine": 3000 },
  "failOn": "block"
}
```

| Field | Meaning |
|---|---|
| `version` | schema version, must be `1` |
| `rules` | rule id or `family/*` → `off` \| `info` \| `warn` \| `block`. An exact id beats its family. The level replaces the rule's own level for every finding of that rule. A family raises [protected rules](#threat-model) too, but never lowers them |
| `exceptions` | list of `{ path, rule?, reason }`. `reason` is mandatory (at least 8 characters). `path` supports `*` (within a segment), `**` (across segments, only as a whole segment) and `?`, rooted at the repository root, case-sensitive; a pattern that matches everything (`**`, `*`, `**/*`) is rejected |
| `thresholds` | the numeric constants the rules use today: `padding`, `leading`, `minCode`, `hugeLine`, `entropy`, `tokenMin`, `base64Min` (higher = fewer findings; each has a sane range) |
| `failOn` | `info` \| `warn` \| `block`: the run fails at this level or higher |

The file is checked strictly: unknown fields, unknown rule ids, broken patterns and out-of-range values are errors that name the field, the value and a suggestion for typos (`appended/pading` → did you mean `appended/padding`?). A broken file is never ignored silently: the defaults apply and the run reports `config/invalid` (block).

**Order of precedence** for the fail threshold: Action input `fail-on` or `--fail-on` (if set), then `failOn` in `.schleuse.json`, then `block`.

## Threat model

A gate that a pull request can reconfigure is no gate. So:

1. **The configuration is read from the base, never from the code under review.** In the action through the API at the target commit (`base.sha`), locally from the merge-base (`--base <ref>`).
2. **A PR that touches `.schleuse.json`** (edits, creates, deletes or renames it) gets its own finding `config/changed` at level block, with a list of every loosening it contains (rules lowered, raised thresholds, later `failOn`, new exceptions). The change has no effect on that run; a maintainer reads it and merges it separately.
3. **Protected rules cannot be turned off or lowered**, neither one by one nor by family: `appended/padding`, `appended/global-tag`, `disguise/magic-bytes`, `autostart/vscode-task`, `project/workflow-pwn-request`, `check/incomplete` and every `marker/*` that blocks (all but `marker/blockchain-dead-drop` and `marker/polinrider-eth-*`). They are the rules with the highest hit severity, and none of them blocks a good case in the [self-test corpus](METRICS.md); if one fires, the answer is to look, not to dial it down. The only way to silence one is an exception that names the rule exactly and the path, with a `reason`. An exception without `rule` or with a family never covers them.
4. **Nothing disappears silently.** Every finding removed by an exception or by `off` is listed in the console, the job summary, the comment and the SARIF file (`suppressions`) as "suppressed because: …" with its reason; downgraded findings say what they were. The summary and the comment list the first 100 and say how many more there are; the console (the job log) and the SARIF file list all of them.
5. File names that contain control or bidi characters never match an exception, and the `config/*` findings cannot be configured at all.

What this does not stop: an exception is trusted once a maintainer has merged it, so an attacker can still put a payload under an excepted path in a later PR. That is why exceptions are narrow by design (rule plus path), visible in every report, and protected rules need a named exception.

## Names before the switch to English

Files written with the earlier German names keep working and mean the same; tests check that. Reports always show the new names. A file may mix both, but giving the same entry under its old and its new name is an error.

| Old | New |
|---|---|
| levels `aus`, `hinweis`, `warnung`, `fehler` | `off`, `info`, `warn`, `block` |
| fields `regeln`, `ausnahmen`, `schwellen` | `rules`, `exceptions`, `thresholds` |
| in an exception: `pfad`, `regel`, `grund` | `path`, `rule`, `reason` |
| thresholds `fuellung`, `fuehrend`, `mindestCode`, `riesenzeile`, `entropie` | `padding`, `leading`, `minCode`, `hugeLine`, `entropy` |
| `anhang/fuellung`, `anhang/riesenzeile`, `anhang/global-tag` | `appended/padding`, `appended/huge-line`, `appended/global-tag` |
| `tarnung/magic-bytes`, `tarnung/base64-block`, `tarnung/unsichtbar`, `tarnung/ketten-lader` | `disguise/magic-bytes`, `disguise/base64-block`, `disguise/invisible`, `disguise/chain-loader` |
| `projekt/workflow-pwn-request`, `projekt/workflow-aus-fork`, `projekt/gitignore-versteck`, `projekt/neues-skript-im-root` | `project/workflow-pwn-request`, `project/workflow-from-fork`, `project/gitignore-hide`, `project/new-script-in-root` |
| `lieferkette/lock-ohne-manifest`, `lieferkette/quelle-gewechselt`, `lieferkette/direkt-von-git-oder-url` | `supply-chain/lock-without-manifest`, `supply-chain/source-changed`, `supply-chain/direct-from-git-or-url` |
| `lieferkette/install-skript`, `lieferkette/registry-umgebogen`, `lieferkette/namensnaehe` | `supply-chain/install-script`, `supply-chain/registry-redirected`, `supply-chain/similar-name` |
| `pruefung/unvollstaendig`, `konfig/aenderung`, `konfig/ungueltig` | `check/incomplete`, `config/changed`, `config/invalid` |
| `selbsttest --regel --datum --korpus`, `config pruefe`, `config zeige` | `selftest --rule --date --corpus`, `config check`, `config show` |

`autostart/*` and `marker/*` kept their names.
