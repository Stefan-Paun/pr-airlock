# schleuse

**A gate for incoming pull requests.** Schleuse reads a PR as *data* through the GitHub API, never checks it out and never runs it, and blocks the way repository-poisoning campaigns like **PolinRider** smuggle code into popular projects.

In 2026 a DPRK-attributed campaign appended obfuscated JavaScript to the end of ordinary config files (`postcss.config.mjs`, `tailwind.config.js`, `eslint.config.mjs`, `next.config.mjs`), hidden behind 500 to 2 000 spaces so it sits off-screen in any diff viewer, shipped loaders disguised as `fa-solid-400.woff2`, and used `.vscode/tasks.json` to run on folder open. Thousands of repositories were infected, and maintainers of large projects (shadcn/ui, NestJS, Prisma, Apache Superset, neutralino) received pull requests carrying the payload inside otherwise plausible changes. Several of them wrote their own grep workflows. Schleuse is that workflow, packaged and dependency-free. It recognises the attacks mainly by their *shape* (code after long whitespace padding, fonts that are really text, tasks that run on folder open) and additionally by known markers from published reports (`marker/*`), which the attacker has already rotated twice.

> Schleuse (German: *lock*, as in a canal lock) lets a PR through only after it has been looked at.

## Use it as a workflow

> **Public repositories: read this first.** Since 2 December 2026 GitHub [blocks `pull_request_target` by default in public repositories](https://github.blog/changelog/2026-11-02-pull_request_target-blocked-by-default-december-2/) unless an Actions event policy allows it. Without that policy the workflow in option A fails with an error and checks nothing. Private and internal repositories are not affected.

| | A: `pull_request_target` + policy | B: `pull_request` |
|---|---|---|
| Setup in a public repository | workflow file and an event policy | workflow file only |
| Workflow file comes from | your default branch | the PR's merge commit, so **the PR can change or remove the check** |
| Comment on PRs from forks | yes, with `pull-requests: write` | no, the token is read-only; findings are in the job log and summary |
| PR with a merge conflict | runs | does not run |

The table and the steps below follow GitHub's documentation ([securely using `pull_request_target`](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target), [events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request)). **Neither option has been run live since the change of 2 December 2026.**

### A: `pull_request_target`, allowed by a policy

```yaml
# .github/workflows/schleuse.yml (full file: examples/schleuse.yml)
name: schleuse
on:
  pull_request_target:        # runs the workflow of your default branch; the PR is only read through the API
permissions:
  contents: read
  pull-requests: write        # for comment: true; without the comment, change it to read
jobs:
  gate:
    runs-on: ubuntu-latest
    steps:
      - uses: Stefan-Paun/pr-airlock@v1
        with:
          comment: true       # one sticky comment with the findings, updated on every push
```

Then allow the event for this one file ([GitHub's guide](https://docs.github.com/en/actions/how-tos/administer/control-workflow-execution)):

1. In the repository: **Settings → Actions → Policies**, create a policy.
2. Target only the workflow file `.github/workflows/schleuse.yml`. The event stays blocked for every other workflow.
3. Under the event rules, allow `pull_request_target`, and set the policy to active.
4. Open a test PR and look at the run. **Policy insights**, next to the policies, lists blocked runs. An organisation or enterprise can add restrictions of its own.

GitHub blocks the event because workflows that check out and run PR code with it leak secrets. Schleuse does neither: no checkout step, no `npm install`, no `${{ }}` inside `run:`. Keep it that way and add no other steps to this workflow. Make the check required in branch protection and the gate is closed; the PR cannot edit it away, because the workflow file comes from your default branch.

### B: `pull_request`, without a policy

[`examples/schleuse-pull-request.yml`](examples/schleuse-pull-request.yml) needs no policy and no write access. The rules and the configuration from the base branch are the same, but the gate is weaker: a fork can edit the workflow file in its own PR and turn the check into one that always passes. A required check does not prevent that. Schleuse reports a changed workflow from a fork (`projekt/workflow-aus-fork`, warn) only if it still runs. Treat B as a help for reviewers, and read changes under `.github/` yourself.

### Inputs and outputs

Inputs: `fail-on` (`block`, `warn`, `info`; unset means `failOn` from `.schleuse.json`, else `block`), `comment` (`false`), `sarif` (path; upload with `github/codeql-action/upload-sarif`), `token`. Outputs: `level`, `findings`.

### Which version `@v1` is

The tag `v1` is the state of 1 November 2026. This README describes the current code. Not in `v1`: `.schleuse.json`, the local commands `diff` and `scan`, `selbsttest`, the `lieferkette/*` rules, `autostart/agent-config`, `tarnung/unsichtbar`, `tarnung/ketten-lader`, the Ethereum markers, the comparison of whole workflow and task files, and the lower severity for `tsc --watch` tasks.

## From the terminal

```sh
node bin/schleuse.mjs pr shadcn-ui/ui#7716          # any PR you can read; token from gh auth token / GITHUB_TOKEN
node bin/schleuse.mjs files postcss.config.mjs public/fonts/*.woff2
node bin/schleuse.mjs pr owner/repo#1 --md report.md --sarif report.sarif --fail-on warn
node bin/schleuse.mjs selbsttest                    # rules against the bundled corpus, see "Self-test" below
```

Exit codes: 0 clean or below threshold, 1 findings at or above `--fail-on`, 2 usage or API error. Node 20+, no dependencies.

## Local mode: `diff` and `scan` (no GitHub, no token)

```sh
node bin/schleuse.mjs diff                      # HEAD against the merge-base with origin/HEAD, main or master
node bin/schleuse.mjs diff main..other-branch   # two-dot: direct comparison; main...other-branch: against the merge-base
node bin/schleuse.mjs diff other-branch         # one revision = the head; base = merge-base with the main branch (--base <rev> to choose)
node bin/schleuse.mjs scan [path]               # every git-tracked file of HEAD: "I cloned this, is it clean?"
```

Same rules, same reports (`--json`, `--md`, `--sarif`, `--fail-on`) and exit codes (0 / 1 / 2) as `pr`. The files come from `git` instead of the API, in the same shape (`filename`, `status`, `additions`, `patch`, `sha`), so a given content yields the same findings either way. Renames and binary files behave as in the API path.

- **Nothing from the checked repo runs.** git is started as a child process with an argument list (never a shell), a cleaned environment (`GIT_CONFIG_NOSYSTEM`, no global config, no inherited `GIT_*`), and `-c` switches that turn off hooks, pager, `core.fsmonitor`; diffs use `--no-ext-diff --no-textconv`. Only read-only object commands (`diff`, `ls-tree`, `cat-file`, `rev-parse`, `merge-base`) are allowed; `status`/`checkout`/`add` (which would touch clean/smudge filters) are refused. Revisions are resolved to commit SHAs first and never passed on as options. Symlinks and submodules are never followed (reported as a note). `.gitattributes` and `.git/config` of the checked repo have no effect; tests with a prepared repo prove it.
- **Configuration works as with `pr`.** `diff` and `scan` apply the `.schleuse.json` of the merge-base (for `scan`: of HEAD against the main branch; on the main branch itself that is HEAD), never the one of the checked head. If the head changes, adds or deletes `.schleuse.json` (a symlink counts too), that is a `konfig/aenderung` finding and the change has no effect. Without a findable main branch `scan` uses the defaults and says so. `schleuse diff` without an argument on the main branch itself (nothing to compare) prints a clear note instead of a silent "0 files".
- **`diff`** reads one patch per file (≤ 1 MB each, ≤ 50 MB in total); code without a patch is read whole from the blob (≤ 5 MB), anything beyond a limit becomes a `pruefung/unvollstaendig` finding as in the API path. At most 3 000 files.
- **`scan`** reads the committed state of `HEAD` from the object database (not the working tree: uncommitted edits and ignored files are not part of it), skips `node_modules` and symlinks (both noted), and checks up to 20 000 files. Rules that only make sense for a change (`projekt/workflow-aus-fork`, `projekt/neues-skript-im-root` and every `lieferkette/*` rule except `registry-umgebogen`) are off in a scan and listed as *not applicable* in the output (`meta.nichtAnwendbar` in the JSON). Run it from the repo root: it always scans the whole repository.
- A leading dash in a file name or revision is safe; use `--` before a positional argument that starts with `-`.

[`examples/pre-merge.sh`](examples/pre-merge.sh) shows a pre-merge call.

## What it checks

| Rule | Severity | What it looks at |
|---|---|---|
| `anhang/fuellung` | block (warn without execution tokens) | an added line with ≥ 120 whitespace characters *inside* it (spaces, tabs, NBSP, em-space, ideographic space, BOM) followed by ≥ 200 characters of code, or ≥ 200 leading whitespace characters; block with execution tokens such as `fromCharCode`, `eval(`, `atob(`, `child_process`, warn when only the entropy is high. Applies to every code-like file including `dist/` and `.min.js`. Measured on real PolinRider PRs: 507 or 2 000 spaces, then 5 000 to 22 000 characters on one line |
| `anhang/riesenzeile` | block in config files, warn elsewhere | one line ≥ 1 500 characters, entropy ≥ 4.3, two or more execution tokens; skipped in `dist/`, `*.min.js`, lockfiles, source maps |
| `anhang/global-tag` | block / warn | the version tag every known variant writes (`global['!']='8-270-2'`, `global.o='5-3-235-du'`, `global.i='A10-…'`: key of at most two characters, value shaped like a version) and the ESM shim `global['r']=require`; `global.TZ = 'UTC'` in a test setup does not match |
| `marker/*` | block (`marker/blockchain-dead-drop` and `marker/polinrider-eth-*`: warn) | literal indicators from the OpenSourceMalware dossier and later reports: markers of variants 1 to 3, shuffle seeds (only in context), decoder names, XOR keys, TRON/Aptos dead-drop addresses, C2 hosts, `temp_auto_push.bat` including the `GIT_AUTHOR_DATE` variant. A file named `config.bat` blocks in the repository root; in a subfolder it blocks only if an added line fits the campaign (git push or commit, forged commit dates, a download, `node`, PowerShell) or the content is unknown, and warns otherwise. The Ethereum addresses come from SafeDep's reports of [30 September](https://safedep.io/blog/polinrider-ethereum-c2-github-repositories) and [24 November 2026](https://safedep.io/blog/polinrider-python-loader-ethereum-calldata) |
| `tarnung/magic-bytes` | block / warn | a `.woff2`, `.ttf`, `.png`, `.jpg`, `.webp`, … whose first bytes are not that format. Block when the content is text or looks like JavaScript, warn when it is merely another binary format (a PNG named `.ico`). `.llf`, a fake font extension named in the [CSA note of 29 November 2026](https://labs.cloudsecurityalliance.org/wp-content/uploads/2026/11/CSA_research_note_polinrider_github_repo_poisoning_20261129-csa-styled.pdf), must start like a real font. Only the first 256 KB of a binary blob are streamed from the API; code files without a diff are fetched up to 5 MB. At most 300 blobs and 50 MB per PR, riskiest first (code, then fonts, images last) |
| `tarnung/base64-block` | warn | a ≥ 2 000-character Base64 run in a source file that is not a data-URL image |
| `tarnung/unsichtbar` | warn | 16 or more invisible characters in a row (variation selectors, tag characters, private use area, zero-width characters, Hangul fillers), the way [Glassworm](https://www.aikido.dev/blog/glassworm-returns-unicode-attack-github-npm-vscode) hides code in a string that looks empty. Emoji, flags, Persian text and icon-font tables stay below that. A payload that mixes in visible characters is not found |
| `tarnung/ketten-lader` | warn | added code that reads a blockchain transaction, decodes hex to text and starts code or a process: the shape of the Python loader SafeDep found in 375 repositories. All three parts must be in the added lines, unencoded. The TypeScript variant Base64-encodes its method names, so this rule misses it |
| `autostart/vscode-task` | block / warn | `.vscode/tasks.json` with `runOn: folderOpen` plus a command. A changed file is read whole and compared with its state before the PR: adding only `runOn` to an existing task, or changing only the command of a task that already runs on open, blocks; an unrelated new task does not. Warn when the only command is a plain TypeScript watcher (`npx tsc --watch` and close variants). Any `args`, `options`, per-OS override, second command, comment or escape sequence keeps it at block, and so does `yarn tsc` or `pnpm tsc` without `exec` (they run a `package.json` script of that name first). It also stays at block when the same PR touches, by file name, something that can change which program `tsc` is: `package.json`, a lockfile, `.npmrc`, `.yarnrc*`, `.yarn/`, `.pnp.*`, `.pnpmfile.cjs`, `pnpm-workspace.yaml`, `node_modules`, `.vscode/settings.json`, or its own `tsc`. Not covered: such a redirect that is already in the repository before the PR. `scan` lists the whole repository, so there any `package.json` keeps it at block |
| `autostart/vscode-settings`, `autostart/idea` | warn | workspace settings that enable automatic tasks; JetBrains startup configuration |
| `autostart/agent-config` | warn | configuration that makes an AI coding agent run something by itself, if the PR adds or changes it: hooks, helper commands, `statusLine` and MCP approvals in `.claude/settings.json`; servers with a `command` or `headersHelper` in `.mcp.json` and `.cursor/mcp.json`; `.cursor/hooks.json`; install and start commands in `.cursor/environment.json`; any script under `.claude/hooks/` or `.cursor/hooks/`. Permissions, servers given only as a URL and entries that were there before are not reported. Both tools have their own trust checks; this rule shows the entry before anyone opens the project. Not covered: hooks in the front matter of skills and agents, scripts a hook calls elsewhere, other agents |
| `autostart/npm-lifecycle` | warn (block if it pipes to a shell) | new or changed `preinstall`/`postinstall`/`prepare` scripts |
| `autostart/pipe-to-shell` | warn (info in docs) | `curl … \| sh`, `iwr … \| iex`, encoded PowerShell |
| `projekt/workflow-pwn-request` | block / warn | a workflow that combines `pull_request_target` with a checkout of the PR head. A changed file is read whole and compared with its state before the PR, so adding only the `ref:` line or only the trigger blocks, and so does renaming a file into the workflow folder; a risky checkout that was already there is not reported again. Warn when a step may fetch the PR's code but the value does not show it (`env.*`, `steps.*`, `github.head_ref`, `gh pr checkout`). Reads YAML by indentation; anchors and reusable workflows are not followed |
| `projekt/workflow-aus-fork` | warn | workflow files changed from a fork |
| `projekt/gitignore-versteck` | warn | `.gitignore` entries the campaign uses to hide its scripts |
| `projekt/neues-skript-im-root` | warn | a new `.bat`/`.ps1`/`.sh` in the repository root |
| `lieferkette/quelle-gewechselt` | block (warn for a new package) | a lockfile (`package-lock.json` v1 to v3 including one-line entries, `yarn.lock` v1 and Berry, `pnpm-lock.yaml` v5 to v9 including tarball and git keys) resolves an existing package from a different host or scheme (other registry, git, `file:`, plain `http`), or its integrity value changes while the version stays the same. `registry.npmjs.org` and `registry.yarnpkg.com` count as one registry; sha1 → sha512 upgrades and a Yarn Berry `cacheKey` change are not a change. A new package from a host the lockfile did not use before is a warning. Only the host is reported, never the full address |
| `lieferkette/registry-umgebogen` | block (warn for GitHub Packages and custom CAs, info for the public npm registry) | an added `.npmrc`, `.yarnrc` or `.yarnrc.yml` line that points the registry or a scope at another host, uses `http`, turns off TLS (`strict-ssl=false`, `enableStrictSsl: false`) or checksums (`checksumBehavior: ignore`). Reports show only the key and host of a registry line, never its path or credentials; token values in other lines are redacted |
| `lieferkette/direkt-von-git-oder-url` | warn | a new or changed dependency in `package.json` (every dependency section on its own, plus `overrides`, `resolutions`, `pnpm.overrides`) given as a git URL, `git@host:` form, `user/repo` shorthand, HTTP tarball, or a `file:`/`link:` path outside the repository. `workspace:`, `npm:` aliases and paths inside the repository are fine |
| `lieferkette/install-skript` | warn | a package in the lockfile gains `hasInstallScript` (npm) or `requiresBuild` (pnpm): a new package that runs code on install, or a new version of an existing one that suddenly does. Not for a lockfile that is added as a whole or migrated to another `lockfileVersion`. Scripts in your own `package.json` are `autostart/npm-lifecycle` |
| `lieferkette/namensnaehe` | warn | a new dependency whose name differs from an existing direct dependency of the same project by one inner character, two swapped characters, separators (`-`, `_`, `.`), case, or a scope one character off. Compared only against your own packages, no list of popular names; `@types/*` and a trailing extra character (`vue`/`vuex`) do not count |
| `lieferkette/lock-ohne-manifest` | info | a lockfile changes package entries but no `package.json` (or `pnpm-workspace.yaml`) in the same project tree changes. Normal for lockfile-only security updates, hence only a note |
| `konfig/aenderung`, `konfig/ungueltig` | block | the PR changes `.schleuse.json`, or the base branch's configuration is invalid or unreadable; see [Configuration](#configuration-schleusejson). Not configurable |
| `pruefung/unvollstaendig` | warn / block | something could not be checked: GitHub omitted a diff and the blob could not be read, the 3 000-file limit was hit, more than 300 blobs, a changed workflow, `tasks.json` or agent configuration that could not be loaded whole, a code file larger than 5 MB, fewer files returned than the PR reports. Block when the unchecked part is code or a font or the file list is truncated, warn when it is only images. |

The `lieferkette/*` rules read only the diff of manifests and lockfiles, plus the head version of a changed `package.json` (≤ 1 MB, counted against the 300-blob and 50 MB limits) to rebuild its base exactly; they make no registry requests. When a lockfile or manifest has no diff, or a changed line cannot be tied to a package because the diff context is too short, the run reports a `pruefung/unvollstaendig` warning (*not checkable*) instead of guessing. Lockfile entries are paired across all hunks of a file, so moving an entry while changing it does not hide the change. In a `scan` only `lieferkette/registry-umgebogen` applies. Known false alarm: a new package from a private mirror gets a `quelle-gewechselt` warning when the diff context does not show that the lockfile already uses that mirror. The field test below predates these rules. A quick check on 2026-12-27 with 26 merged PRs of next.js, tailwindcss, shadcn/ui, NestJS and Prisma gave no block and one warning (*not checkable*); that is a smoke test, not a rate. A second check the same day, with the rules above that read whole files, covered 65 merged PRs, 40 of them picked by title because they touch workflows, tasks or agent configuration: no block, 9 with a warning (6 of them `autostart/agent-config`).

One finding per file and rule, keeping the highest severity. Findings carry a sanitised 160-character excerpt. File names, excerpts and reasons are cleaned before they reach your terminal, the job summary or the comment: control and bidi characters are removed, line breaks become `␊`, Markdown syntax is escaped or wrapped in code spans, and a `::` at the start of a log line is neutralised so a file name cannot issue workflow commands. Comments are truncated below GitHub's 65 536-character limit, and only Schleuse's own bot comment is ever updated.

## Configuration: `.schleuse.json`

A project can tune the gate with a `.schleuse.json` in the repository root (example: [`examples/schleuse.json`](examples/schleuse.json)). Validate it with `node bin/schleuse.mjs config pruefe [file]`, see what is in effect with `config zeige [file]` (`--base <ref>` reads it from the merge-base instead of the working tree).

```json
{
  "version": 1,
  "regeln": { "autostart/pipe-to-shell": "hinweis", "tarnung/*": "warnung" },
  "ausnahmen": [{ "pfad": "test/fixtures/**", "regel": "anhang/riesenzeile", "grund": "synthetic test data" }],
  "schwellen": { "riesenzeile": 3000 },
  "failOn": "fehler"
}
```

| Field | Meaning |
|---|---|
| `version` | schema version, must be `1` |
| `regeln` | rule id or `family/*` → `aus` \| `hinweis` \| `warnung` \| `fehler` (= info / warn / block). An exact id beats its family. The level replaces the rule's own level for every finding of that rule |
| `ausnahmen` | list of `{ pfad, regel?, grund }`. `grund` is mandatory (at least 8 characters). `pfad` supports `*` (within a segment), `**` (across segments, only as a whole segment) and `?`, rooted at the repository root, case-sensitive; a pattern that matches everything (`**`, `*`, `**/*`) is rejected |
| `schwellen` | the numeric constants the rules use today: `fuellung`, `fuehrend`, `mindestCode`, `riesenzeile`, `entropie`, `tokenMin`, `base64Min` (higher = fewer findings; each has a sane range) |
| `failOn` | `hinweis` \| `warnung` \| `fehler`: the run fails at this level or higher |

The file is checked strictly: unknown fields, unknown rule ids, broken patterns and out-of-range values are errors that name the field, the value and a suggestion for typos (`anhang/fuelung` → did you mean `anhang/fuellung`?). A broken file is never ignored silently: the defaults apply and the run reports `konfig/ungueltig` (fehler).

**Order of precedence** for the fail threshold: Action input `fail-on` / CLI `--fail-on` (if set) > `failOn` in `.schleuse.json` > `block`. Without a file nothing changes.

### Threat model

A gate that a pull request can reconfigure is no gate. So:

1. **The configuration is read from the base, never from the code under review.** In the Action via the API at the target commit (`base.sha`), locally from the merge-base (`--base <ref>`).
2. **A PR that touches `.schleuse.json`** (edits, creates, deletes or renames it) gets its own finding `konfig/aenderung` at level fehler, with a list of every loosening it contains (rules lowered, new exceptions, raised thresholds, later `failOn`). The change has no effect on that run; a maintainer reads it and merges it separately.
3. **Protected rules cannot be turned off or lowered**, neither one by one nor by family: `anhang/fuellung`, `anhang/global-tag`, `tarnung/magic-bytes`, `autostart/vscode-task`, `projekt/workflow-pwn-request`, `pruefung/unvollstaendig` and every `marker/*` that blocks (all but `marker/blockchain-dead-drop` and `marker/polinrider-eth-*`). They are the rules with the highest hit severity, and none of them blocks a good case in the [self-test corpus](docs/KENNZAHLEN.md); if one fires, the answer is to look, not to dial it down. The only way to silence one is an exception that names the rule exactly and the path, with a `grund`. An exception without `regel` or with a family never covers them.
4. **Nothing disappears silently.** Every finding removed by an exception or by `aus` is listed in the console, the job summary, the comment and the SARIF file (`suppressions`) as "unterdrückt wegen: …" with its reason; downgraded findings say what they were.
5. File names that contain control or bidi characters never match an exception, and the `konfig/*` findings cannot be configured at all.

What this does not stop: an exception is trusted once a maintainer has merged it, so an attacker can still put a payload under an excepted path in a later PR. That is why exceptions are narrow by design (rule plus path), visible in every report, and protected rules need a named exception.

## Self-test: hit rate and false alarms per rule

```sh
node bin/schleuse.mjs selbsttest                      # table per rule, exit 1 on an unmarked miss or false alarm
node bin/schleuse.mjs selbsttest --regel 'anhang/*'   # one rule or family
node bin/schleuse.mjs selbsttest --format md --datum 2026-12-27 > docs/KENNZAHLEN.md
```

Every rule runs against a bundled corpus in [`korpus/`](korpus/): one folder per case with a `fall.json` (id, `boese`/`gut`, expected rules, reason) and the diff as a fixture (`kopf` adds the whole file after the change, for rules that read more than the diff). *Bad* cases reproduce only the **shape** of known attacks (padding, appended block, auto-run entry); the payload is an inert placeholder such as `console.log('platzhalter')`, and a hygiene check in `npm test` rejects execution calls, addresses outside reserved example domains, and Base64 or escape runs that decode to text. *Good* cases are harmless changes that are easy to confuse: minified files, build configs, long data lines, editor tasks, translations, lockfile updates. Rates always come with their counts. Known limits of a rule are marked in the case (`bekannt`, with the severity for a false alarm) and listed, not hidden; they count in the rates but do not fail the run. If one disappears or a known false alarm changes severity, the self-test fails until the corpus is updated. The current numbers are in [docs/KENNZAHLEN.md](docs/KENNZAHLEN.md) (German); `npm test` checks that the file matches the corpus. They say the rules catch the shapes they were built for, not that unknown attacks are caught.

## Field test (2026-11-01)

| Set | PRs | Result |
|---|---:|---|
| documented PolinRider PRs: prisma/prisma-examples #8391, neutralinojs #1602, prisma-zod-generator #363 | 3 | all **block** (markers, padding rule, `.gitignore` hide) |
| latest merged PRs of next.js, tailwindcss, shadcn/ui, NestJS, Prisma | 15 | clean |
| merged PRs whose title names `postcss.config.mjs`, `tailwind.config` or `eslint.config.mjs` | 10 | clean |
| merged PRs adding `.woff2` fonts | 6 | clean |

The three attack PRs were known while the rules were built (the padding thresholds of `anhang/fuellung` were measured on real PolinRider PRs, see above). The first row therefore shows that the rules catch the cases they were tuned on; it is not a detection rate, and new variants are untested. The 31 merged PRs are a sample check for false alarms.

## What it does not do

- It does not execute, install or parse the PR's code semantically. A payload split across many short lines without padding would need a different detector.
- GitHub returns at most 3 000 changed files per PR and omits diffs for very large files. Code files without a diff are fetched whole (up to 5 MB) and checked; everything that still cannot be checked becomes a `pruefung/unvollstaendig` finding (warn for images, block for code and fonts) instead of a silent pass.
- A clean result means *none of the known shapes*, not *safe*.
- It is not a replacement for scanning your own machine or organisation after an infection; see [wormward](https://github.com/0fatihyildiz/wormward) and the [OpenSourceMalware dossier](https://github.com/OpenSourceMalware/PolinRider) for that.

## Development

```sh
node --test test/*.test.mjs
```

Test fixtures are synthetic: they reproduce the *shape* of the payloads (padding, line length, entropy, tokens, tag syntax), never working code. Modules: `lib/diff.mjs` (patch parsing), `lib/regeln/*` (one file per rule family, pure functions over added lines and blob bytes; `ganz.mjs` rebuilds the state before the PR for files that are read whole), `lib/lieferkette/leser.mjs` (tolerant line-based readers for manifests and lockfiles from a diff), `lib/github.mjs` (API client with injectable `fetch`), `lib/pruefung.mjs`, `lib/git.mjs` (sandboxed git child process) and `lib/lokal.mjs` (local `diff`/`scan`: git → API-shaped file list), `lib/konfig/*` (pattern matching, schema, applying rules and exceptions, change detection, `config` commands), `lib/bericht/*` (console, Markdown, SARIF), `lib/selbsttest/*` (corpus loader, hygiene check, evaluation, reports for `selbsttest`), `bin/action.mjs`, `bin/schleuse.mjs`.

## Credits

Indicators and campaign analysis: [OpenSourceMalware](https://opensourcemalware.com) PolinRider dossier and follow-up issues. The API-only, no-checkout design follows the hand-written PR content guard the NestJS maintainers published. MIT.
