# Metrics

Generated on 2027-01-02 with `node bin/schleuse.mjs selftest --format md --date 2027-01-02`. Do not edit by hand: `npm test` checks that this file matches the corpus.

**Corpus:** 101 bad cases (they reproduce the *shape* of known attacks, the content is an inert placeholder) and 102 good cases (harmless changes that are easy to confuse). Everything is in [`korpus/`](../korpus/), one folder per case with a reason. The case names and reasons there are in German.

## Total

| | Result |
|---|---|
| Expected findings reported (at the expected level) | 99% (110/111) |
| Bad cases fully detected | 99% (100/101) |
| Good cases with a false alarm (warn or higher) | 6% (6/102) |
| Deviations | 7 known, 0 open |

## Per rule

Hits: of the bad cases that expect this rule, how many it reports at the expected level. False alarms: good cases on which it reports warn or higher.

| Rule | Hits | False alarms |
|---|---:|---:|
| `appended/padding` | 94% (15/16) | 0% (0/102) |
| `appended/huge-line` | 100% (3/3) | 0% (0/102) |
| `appended/global-tag` | 100% (6/6) | 0% (0/102) |
| `marker/polinrider-bat` | 100% (3/3) | 1% (1/102) |
| `marker/polinrider-v1` | 100% (1/1) | 0% (0/102) |
| `marker/polinrider-v1-decoder` | 100% (1/1) | 0% (0/102) |
| `marker/polinrider-v1-seed` | 100% (1/1) | 0% (0/102) |
| `marker/polinrider-v2` | 100% (1/1) | 0% (0/102) |
| `marker/polinrider-v2-seed` | 100% (1/1) | 0% (0/102) |
| `marker/polinrider-global-bang` | 100% (1/1) | 0% (0/102) |
| `marker/polinrider-global-v` | 100% (1/1) | 0% (0/102) |
| `marker/polinrider-v3-tag` | 100% (1/1) | 0% (0/102) |
| `marker/polinrider-xor-1` | 100% (1/1) | 0% (0/102) |
| `marker/polinrider-xor-2` | 100% (1/1) | 0% (0/102) |
| `marker/polinrider-c2-tron-1` | 100% (1/1) | 0% (0/102) |
| `marker/polinrider-c2-tron-2` | 100% (1/1) | 0% (0/102) |
| `marker/polinrider-c2-aptos-1` | 100% (1/1) | 0% (0/102) |
| `marker/polinrider-c2-aptos-2` | 100% (1/1) | 0% (0/102) |
| `marker/polinrider-c2-host` | n/a (0/0) | 0% (0/102) |
| `marker/blockchain-dead-drop` | n/a (0/0) | 0% (0/102) |
| `marker/polinrider-eth-python` | 100% (1/1) | 0% (0/102) |
| `marker/polinrider-eth-typescript` | 100% (1/1) | 0% (0/102) |
| `marker/polinrider-eth-c2` | 100% (1/1) | 0% (0/102) |
| `marker/polinrider-staking-uuid` | 100% (1/1) | 0% (0/102) |
| `marker/polinrider-propagation` | 100% (1/1) | 0% (0/102) |
| `disguise/magic-bytes` | 100% (8/8) | 0% (0/102) |
| `disguise/data-after-end` | 100% (2/2) | 0% (0/102) |
| `disguise/base64-block` | 100% (1/1) | 1% (1/102) |
| `disguise/invisible` | 100% (2/2) | 0% (0/102) |
| `disguise/chain-loader` | 100% (1/1) | 0% (0/102) |
| `autostart/vscode-task` | 100% (8/8) | 2% (2/102) |
| `autostart/vscode-settings` | 100% (1/1) | 0% (0/102) |
| `autostart/idea` | 100% (1/1) | 0% (0/102) |
| `autostart/agent-config` | 100% (3/3) | 0% (0/102) |
| `autostart/devcontainer` | 100% (1/1) | 0% (0/102) |
| `autostart/code-workspace` | 100% (1/1) | 0% (0/102) |
| `autostart/direnv` | 100% (1/1) | 0% (0/102) |
| `autostart/git-hooks` | 100% (2/2) | 0% (0/102) |
| `autostart/build-wrapper` | 100% (1/1) | 0% (0/102) |
| `autostart/native-build` | 100% (1/1) | 0% (0/102) |
| `autostart/npm-lifecycle` | 100% (3/3) | 1% (1/102) |
| `autostart/pipe-to-shell` | 100% (4/4) | 0% (0/102) |
| `project/workflow-pwn-request` | 100% (8/8) | 0% (0/102) |
| `project/workflow-from-fork` | 100% (1/1) | 0% (0/102) |
| `project/gitignore-hide` | 100% (2/2) | 0% (0/102) |
| `project/new-script-in-root` | 100% (2/2) | 0% (0/102) |
| `supply-chain/lock-without-manifest` | 100% (1/1) | 0% (0/102) |
| `supply-chain/source-changed` | 100% (2/2) | 1% (1/102) |
| `supply-chain/direct-from-git-or-url` | 100% (1/1) | 0% (0/102) |
| `supply-chain/install-script` | 100% (1/1) | 0% (0/102) |
| `supply-chain/registry-redirected` | 100% (2/2) | 0% (0/102) |
| `supply-chain/similar-name` | 100% (1/1) | 0% (0/102) |
| `check/incomplete` | 100% (2/2) | 0% (0/102) |

## Known deviations

These cases show known limits of the rules. They count in the rates above but do not fail the self-test. If one disappears, the self-test fails until the corpus is updated.

- `config-bat-unterordner` (false alarm, `marker/polinrider-bat`, found: warn): It has the name of the campaign's orchestrator script. In a subfolder and without matching content it is only warn instead of block.
- `data-url-schrift` (false alarm, `disguise/base64-block`, found: warn): The rule only exempts data:image/. An embedded font looks like a packed payload to it; warn only.
- `fuellung-knapp-unter-schwelle` (missed, `appended/padding`, found: nothing): The threshold is 120 whitespace characters (measured: real cases have 500 to 2000). Shorter padding is usually still visible on screen; the threshold can be lowered in .schleuse.json.
- `lieferkette-privater-mirror` (false alarm, `supply-chain/source-changed`, found: warn): The rule only reads the diff. If the host used so far is not in the context, a private mirror looks like a foreign source. Warn only; packages from the public npm registry are not affected.
- `package-prepare-husky` (false alarm, `autostart/npm-lifecycle`, found: warn): The rule deliberately warns on every new install/prepare script because it runs on every install; "husky" is harmless, but a list of harmless values would be easy to abuse. Warn only, does not block by default.
- `vscode-tasks-watch-folderopen` (false alarm, `autostart/vscode-task`, found: warn): An npm watch task with folderOpen has no command field; the rule still warns because it does not check what is behind the npm script. Warn only.
- `vscode-tasks-watch-shell` (false alarm, `autostart/vscode-task`, found: warn): A plain tsc watcher is common and no longer blocks. It still starts by itself when the folder is opened, so a warning remains.

## Rules without a bad case in the corpus

- `marker/polinrider-c2-host`: needs a real host name; the corpus contains only example domains. Covered in test/regeln.test.mjs.
- `marker/blockchain-dead-drop`: needs the address of a real blockchain API host; the corpus contains only example domains.

## What these numbers say

They show how well each rule recognises the shape it was built for and how often it reports a harmless change that looks similar. The bad cases reproduce shapes known from reports on PolinRider and related campaigns; the good cases were chosen because they are easy to confuse.

They say nothing about unknown attacks. Someone who knows the rules can build an attack that none of them reports. A hit rate of 100% only means that no known shape in this corpus slips through. The false alarm rate holds for this corpus, not for every project; real projects contain other harmless files. The field test against real pull requests is in [FIELD-TEST.md](FIELD-TEST.md).
