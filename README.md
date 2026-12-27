# Schleuse (pr-airlock)

**A gate for incoming pull requests.** Schleuse reads a PR as *data* through the GitHub API, never checks it out and never runs it, and blocks the way repository-poisoning campaigns like **PolinRider** smuggle code into popular projects.

In 2026 a DPRK-attributed campaign appended obfuscated JavaScript to the end of ordinary config files (`postcss.config.mjs`, `tailwind.config.js`, `eslint.config.mjs`, `next.config.mjs`), hidden behind 500 to 2 000 spaces so it sits off-screen in any diff viewer, shipped loaders disguised as `fa-solid-400.woff2`, and used `.vscode/tasks.json` to run on folder open. Thousands of repositories were infected, and maintainers of large projects (shadcn/ui, NestJS, Prisma, Apache Superset, neutralino) received pull requests carrying the payload inside otherwise plausible changes. Several of them wrote their own grep workflows. Schleuse is that workflow, packaged and dependency-free. It recognises the attacks mainly by their *shape* (code after long whitespace padding, fonts that are really text, tasks that run on folder open) and additionally by known markers from published reports (`marker/*`), which the attacker has already rotated twice.

> Schleuse (German: *lock*, as in a canal lock) lets a PR through only after it has been looked at. The repository and the action are called `pr-airlock`; the command, the workflow file and the configuration (`.schleuse.json`) are called `schleuse`. It is one tool.

Two ways to use it: [as a workflow](#use-it-as-a-workflow) that checks every incoming PR, or [from the terminal](#from-the-terminal), which needs only a clone and Node 20+.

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

[`examples/schleuse-pull-request.yml`](examples/schleuse-pull-request.yml) needs no policy and no write access. The rules and the configuration from the base branch are the same, but the gate is weaker: a fork can edit the workflow file in its own PR and turn the check into one that always passes. A required check does not prevent that. Schleuse reports a changed workflow from a fork (`project/workflow-from-fork`, warn) only if it still runs. Treat B as a help for reviewers, and read changes under `.github/` yourself.

### Inputs and outputs

Inputs: `fail-on` (`block`, `warn`, `info`; unset means `failOn` from `.schleuse.json`, else `block`), `comment` (`false`), `sarif` (path, in a folder that exists; upload with `github/codeql-action/upload-sarif`), `token`. Outputs: `level`, `findings`.

### Which commit is judged

A run judges only the commit it was started for. GitHub's file list always shows the newest state of a PR, so Schleuse compares the head commit before and after reading the list. If a newer push is already there, the run fails with a message and judges nothing; the push has its own run. Re-running the job of an older commit fails for the same reason. The report and the comment name the commit.

### Which version `@v1` is

The tag `v1` points to the newest 1.x release, at the moment v1.1.0. To pin one exact state, use the full commit SHA instead of the tag. Coming from v1.0.0 (1 November 2026): the output is English now and the rules have new ids ([table](#names-before-the-switch-to-english)); a code scanning setup that filters by rule id has to switch to them, and `--json` has English field names.

## From the terminal

You need git and Node 20 or newer. There is nothing to install and no dependencies.

```sh
git clone https://github.com/Stefan-Paun/pr-airlock.git
cd pr-airlock
node bin/schleuse.mjs selftest                      # no network: the rules against the bundled corpus, last line "Result: passed"
node bin/schleuse.mjs pr prisma/prisma-examples#8391   # a real PolinRider PR from the field test below; only read, never run
```

The second command ends with exit code 1, because it finds something. Shortened output:

```text
Schleuse · prisma/prisma-examples#8391 · commit 57475fa · 15 files checked
  65 block · 1 warn · 0 info
  BLOCK appended/padding  accelerate/accelerate-hacker-news/postcss.config.mjs:12
        Code hidden behind 507 whitespace characters inside a line (fromCharCode, .split(, .join(). This is how PolinRider appends its loader to config files.
```

A clean run ends with exit code 0 and says:

```text
  Nothing suspicious. That does not mean safe, only: none of the shapes Schleuse knows.
```

**Token.** `pr` works without a token for public repositories, but GitHub then allows only [60 requests per hour](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) for your IP address. A PR takes at least four requests, plus one for each file that has to be read whole. For more than a few PRs set `GITHUB_TOKEN`, or log in once with `gh auth login`; Schleuse then uses that token. When the limit is used up and the reset is more than six minutes away, it stops with a message instead of waiting.

**Network.** A read from the API that fails on the way (connection error, or status 500, 502, 503, 504) is repeated up to two times, at most ten times per run; if it still fails, the file counts as unchecked, or the run ends with exit code 2 and the reason. Behind a proxy: Node ignores `HTTPS_PROXY` unless you also set `NODE_USE_ENV_PROXY=1`, which needs [Node 22.21](https://nodejs.org/docs/latest-v22.x/api/cli.html#node_use_env_proxy1) or 24.

On your own project, call it by the path of the clone. File names, `owner/repo#1` and `~/pr-airlock` are placeholders here:

```sh
cd ~/my-project
node ~/pr-airlock/bin/schleuse.mjs files postcss.config.mjs public/fonts/icons.woff2
node ~/pr-airlock/bin/schleuse.mjs pr owner/repo#1 --md report.md --sarif report.sarif --fail-on warn
```

`files` names each file by its path from the root of the repository you are in, so it does not matter from which subfolder you call it. Outside a git repository call it from the top folder of the project; a note reminds you. Windows is not tested.

`--help` lists all commands. It writes `schleuse` for `node <clone>/bin/schleuse.mjs`.

Exit codes: 0 clean or below threshold, 1 findings at or above `--fail-on`, 2 usage or API error.

## Local mode: `diff` and `scan` (no GitHub, no token)

Run these inside the repository you want to check, again with the path of your clone in front of `bin/schleuse.mjs`.

```sh
node bin/schleuse.mjs diff                      # HEAD against the merge-base with origin/HEAD, main or master
node bin/schleuse.mjs diff main..other-branch   # two-dot: direct comparison; main...other-branch: against the merge-base
node bin/schleuse.mjs diff other-branch         # one revision = the head; base = merge-base with the main branch (--base <rev> to choose)
node bin/schleuse.mjs scan [path]               # every git-tracked file of HEAD: "I cloned this, is it clean?"
```

**A `scan` of this repository itself reports dozens of findings and exits with 1. That is expected.** Schleuse contains the patterns it searches for: they are in the marker list (`lib/regeln/`), the inert test cases (`korpus/`, `test/`), and this README and an example that quote them. Any scanner that carries its search patterns as plain text has this problem; the one false block in the [field test](#field-test-2026-12-27) is such a case.

Same rules, same reports (`--json`, `--md`, `--sarif`, `--fail-on`) and exit codes (0 / 1 / 2) as `pr`. The files come from `git` instead of the API, in the same shape (`filename`, `status`, `additions`, `patch`, `sha`), so a given content yields the same findings either way. Renames and binary files behave as in the API path.

- **Nothing from the checked repo runs.** git is started as a child process with an argument list (never a shell), a cleaned environment (`GIT_CONFIG_NOSYSTEM`, no global config, no inherited `GIT_*`, no fetching of missing objects), and `-c` switches that turn off hooks, pager, `core.fsmonitor`; diffs use `--no-ext-diff --no-textconv`. Only read-only object commands (`diff`, `ls-tree`, `cat-file`, `rev-parse`, `merge-base`) are allowed; `status`/`checkout`/`add` (which would touch clean/smudge filters) are refused. Revisions are resolved to commit SHAs first and never passed on as options. Symlinks and submodules are never followed (reported as a note). `.gitattributes` and `.git/config` of the checked repo have no effect; tests with a prepared repo prove it. One consequence: git refuses to read a repository that belongs to another user (common in containers and on mounted drives), and the usual way out, `git config --global --add safe.directory …`, has no effect here. Run Schleuse as the owner of the folder or on a clone of your own; the error message says so.
- **Use a full clone.** `diff`, `files --base` and `config show --base` need the common ancestor; in a shallow clone (`--depth 1`, the default of `actions/checkout`) run `git fetch --unshallow` first. In a partial clone (`--filter=…`) objects can be missing, and Schleuse does not download them: `git fetch --refetch --no-filter` gets them. Without them the command stops with exit code 2.
- **Configuration works as with `pr`.** `diff` and `scan` apply the `.schleuse.json` of the merge-base (for `scan`: of HEAD against the main branch; on the main branch itself that is HEAD), never the one of the checked head. If the head changes, adds or deletes `.schleuse.json` (a symlink counts too), that is a `config/changed` finding and the change has no effect. Without a findable main branch `scan` uses the defaults and says so. `schleuse diff` without an argument on the main branch itself (nothing to compare) prints a clear note instead of a silent "0 files".
- **`diff`** reads one patch per file (≤ 1 MB each, ≤ 50 MB in total); code without a patch is read whole from the blob (≤ 5 MB). What stays unchecked is reported as in the API path: a `check/incomplete` finding or, for file types that no rule reads whole, a note ([details](#what-it-does-not-do)). At most 3 000 files.
- **`scan`** reads the committed state of `HEAD` from the object database (not the working tree: uncommitted edits and ignored files are not part of it), skips `node_modules`, symlinks and submodules (all noted), and checks up to 20 000 files. Rules that only make sense for a change (`project/workflow-from-fork`, `project/new-script-in-root` and every `supply-chain/*` rule except `registry-redirected`) are off in a scan and listed as *not applicable* in the output (`meta.notApplicable` in the JSON). Run it from the repo root: it always scans the whole repository.
- A leading dash in a file name or revision is safe; use `--` before a positional argument that starts with `-`.

[`examples/pre-merge.sh`](examples/pre-merge.sh) shows a pre-merge call.

## What it checks

| Rule | Severity | What it looks at |
|---|---|---|
| `appended/padding` | block (warn without execution tokens) | an added line with ≥ 120 whitespace characters *inside* it (spaces, tabs, NBSP, em-space, ideographic space, BOM) followed by ≥ 200 characters of code, or ≥ 200 leading whitespace characters; block with execution tokens such as `fromCharCode`, `eval(`, `atob(`, `child_process`, warn when only the entropy is high. Applies to every code-like file including `dist/` and `.min.js`. Measured on real PolinRider PRs: 507 or 2 000 spaces, then 5 000 to 22 000 characters on one line |
| `appended/huge-line` | block in config files, warn elsewhere | one line ≥ 1 500 characters, entropy ≥ 4.3, two or more execution tokens; config files are the ones a tool loads by itself, by name: `*.config.js`, `.eslintrc.js` and other `.*rc.js`, `*.conf.js`, `.pnpmfile.cjs`, `webpack.*.js` and similar. Skipped for generated and third-party files: `dist/`, `out/`, `vendor/`, `.next/`, `node_modules/`, `build/` (except config files in it), `*.min.js` and `*-min.js` (also `.mjs`), `*.bundle.js`, lockfiles, source maps, snapshots |
| `appended/global-tag` | block / warn | the version tag every known variant writes (`global['!']='8-270-2'`, `global.o='5-3-235-du'`, `global.i='A10-…'`: key of at most two characters, value shaped like a version) and the ESM shim `global['r']=require`, with or without a semicolon; `globalThis` and backticks count the same; `global.TZ = 'UTC'` in a test setup does not match |
| `marker/*` | block (`marker/blockchain-dead-drop` and `marker/polinrider-eth-*`: warn) | literal indicators from the OpenSourceMalware dossier and later reports: markers of variants 1 to 3, shuffle seeds (only in context), decoder names, XOR keys, TRON/Aptos dead-drop addresses, C2 hosts, `temp_auto_push.bat` including the `GIT_AUTHOR_DATE` variant. A file named `config.bat` blocks in the repository root; in a subfolder it blocks only if an added line fits the campaign (git push or commit, forged commit dates, a download, `node`, PowerShell) or the content is unknown, and warns otherwise. The Ethereum addresses come from SafeDep's reports of [30 September](https://safedep.io/blog/polinrider-ethereum-c2-github-repositories) and [24 November 2026](https://safedep.io/blog/polinrider-python-loader-ethereum-calldata) |
| `disguise/magic-bytes` | block / warn | a `.woff2`, `.ttf`, `.eot`, `.png`, `.jpg`, `.webp`, … whose first bytes are not that format, or that has the right signature followed by plain text (`wOF2=0;…` is valid JavaScript), by a comment or an assignment (`GIF89a/*…`, which stays a script even with NUL bytes in the comment) or, for WOFF, TTF and OTF, by fields no real font has. Block when the content is text or looks like JavaScript, warn when it is merely another binary format (a PNG named `.ico`). `.llf`, a fake font extension named in the [CSA note of 29 November 2026](https://labs.cloudsecurityalliance.org/wp-content/uploads/2026/11/CSA_research_note_polinrider_github_repo_poisoning_20261129-csa-styled.pdf), must start like a real font. Only the first 256 KB of a binary blob are streamed from the API; code files without a diff are fetched up to 5 MB. At most 300 blobs and 50 MB per PR, riskiest first (code, then fonts, images last) |
| `disguise/base64-block` | warn | a ≥ 2 000-character Base64 run in a source file that is not a data-URL image |
| `disguise/invisible` | warn | 16 or more invisible characters in a row (variation selectors, tag characters, private use area, zero-width characters, Hangul fillers), the way [Glassworm](https://www.aikido.dev/blog/glassworm-returns-unicode-attack-github-npm-vscode) hides code in a string that looks empty. Emoji, flags, Persian text and icon-font tables stay below that. A payload that mixes in visible characters is not found |
| `disguise/chain-loader` | warn | added code that reads a blockchain transaction, decodes hex to text and starts code or a process: the shape of the Python loader SafeDep found in 375 repositories. All three parts must be in the added lines, unencoded. The TypeScript variant Base64-encodes its method names, so this rule misses it |
| `autostart/vscode-task` | block / warn | `.vscode/tasks.json` with `runOn: folderOpen` plus a command. A changed file is read whole and compared with its state before the PR: adding only `runOn` to an existing task, or changing only the command of a task that already runs on open, blocks; an unrelated new task does not. Warn when the only command is a plain TypeScript watcher (`npx tsc --watch` and close variants). Any `args`, `options`, per-OS override, second command, comment or escape sequence keeps it at block, and so does `yarn tsc` or `pnpm tsc` without `exec` (they run a `package.json` script of that name first). It also stays at block when the same PR touches, by file name, something that can change which program `tsc` is: `package.json`, a lockfile, `.npmrc`, `.yarnrc*`, `.yarn/`, `.pnp.*`, `.pnpmfile.cjs`, `pnpm-workspace.yaml`, `node_modules`, `.vscode/settings.json`, or its own `tsc`. Not covered: such a redirect that is already in the repository before the PR. `scan` lists the whole repository, so there any `package.json` keeps it at block. A `tasks.json` that is a symlink is a warning, because its target is not followed |
| `autostart/vscode-settings`, `autostart/idea` | warn | workspace settings that enable automatic tasks; JetBrains startup configuration |
| `autostart/agent-config` | warn | configuration that makes an AI coding agent run something by itself, if the PR adds or changes it: hooks, helper commands, `statusLine` and MCP approvals in `.claude/settings.json`; servers with a `command` or `headersHelper` in `.mcp.json` and `.cursor/mcp.json`; `.cursor/hooks.json`; install and start commands in `.cursor/environment.json`; any script under `.claude/hooks/` or `.cursor/hooks/`. Permissions, servers given only as a URL and entries that were there before are not reported. Both tools have their own trust checks; this rule shows the entry before anyone opens the project. Not covered: hooks in the front matter of skills and agents, scripts a hook calls elsewhere, other agents |
| `autostart/npm-lifecycle` | warn / block | new or changed `preinstall`/`postinstall`/`prepare` scripts, of any length. Block if the command runs a download in a shell (the forms of `autostart/pipe-to-shell`) or contains `node -e`, `eval` or `base64`, even in a harmless snippet. The name and the command may be on different lines, as long as the diff shows both |
| `autostart/pipe-to-shell` | warn (info in docs) | `curl … \| sh`, also with `sudo`, `env` or a path (`\| sudo /bin/bash`), `sh -c "$(curl …)"`, `bash <(curl …)`, `eval "$(curl …)"`, `source <(curl …)`; `iwr … \| iex`, encoded PowerShell. All on one line; a download that is saved first and run later is not found |
| `project/workflow-pwn-request` | block / warn | a workflow that combines `pull_request_target` with a checkout of the PR head. A changed file is read whole and compared with its state before the PR, so adding only the `ref:` line or only the trigger blocks, and so does renaming a file into the workflow folder; a risky checkout that was already there is not reported again. Warn when a step may fetch the PR's code but the value does not show it (a `ref:` or `repository:` with any expression not known to be harmless, such as `env.*`, `matrix.*` or `github.head_ref`; the PR head as `ref:` of another action or a reusable workflow; `gh pr checkout`; `git clone` of the PR's repository or branch; or, in a workflow that mentions the PR head, `git fetch`, `checkout`, `clone`, `worktree add` and similar or a tarball download with a variable, also as `git -C . …`). That is a block when the added lines themselves contain the trigger, a checkout and the PR head. A PR head that is only passed on as a value, to a script or to an action under a name other than `ref` or `repository`, is not reported, so one that fetches it is missed. So are a download whose whole address is in a variable (`curl "$URL"`) and single files read through the API. Comments never count. Reads YAML by indentation; anchors, local actions and reusable workflows are not followed |
| `project/workflow-from-fork` | warn | workflow files changed from a fork |
| `project/gitignore-hide` | warn | `.gitignore` entries the campaign uses to hide its scripts |
| `project/new-script-in-root` | warn | a new `.bat`/`.ps1`/`.sh` in the repository root |
| `supply-chain/source-changed` | block (warn for a new package) | a lockfile (`package-lock.json` v1 to v3 including one-line entries, `yarn.lock` v1 and Berry, `pnpm-lock.yaml` v5 to v9 including tarball and git keys) resolves an existing package from a different host or scheme (other registry, git, `file:`, plain `http`), or its integrity value changes while the version stays the same. `registry.npmjs.org` and `registry.yarnpkg.com` count as one registry; sha1 → sha512 upgrades and a Yarn Berry `cacheKey` change are not a change. A `version`, `resolved` or `integrity` listed twice in one npm or Yarn entry also blocks, because npm uses the last value and a reader sees the first. A new package from a host the lockfile did not use before is a warning, and so is such an address added to an npm entry that had none (git or plain `http` there blocks). Not covered: another package or repository behind the same host, for example a different tarball on `registry.npmjs.org` or a fork on `github.com`. Only the host is reported, never the full address |
| `supply-chain/registry-redirected` | block (warn for GitHub Packages and custom CAs, info for the public npm registry) | an added `.npmrc`, `.yarnrc` or `.yarnrc.yml` line that points the registry or a scope at another host, uses `http`, turns off TLS (`strict-ssl=false`, `enableStrictSsl: false`) or checksums (`checksumBehavior: ignore`). Without a diff (NUL byte, too large), or when the file was renamed or moved to this place, the whole file is read and every line counts as added. Reports show only the key and host of a registry line, never its path or credentials; token values in other lines are redacted |
| `supply-chain/direct-from-git-or-url` | warn | a new or changed dependency in `package.json` (every dependency section on its own, plus `overrides`, `resolutions`, `pnpm.overrides`) given as a git URL, `git@host:` form, `user/repo` shorthand, HTTP tarball, or a `file:`/`link:` path outside the repository. `workspace:`, `npm:` aliases and paths inside the repository are fine |
| `supply-chain/install-script` | warn | a package in the lockfile gains `hasInstallScript` (npm) or `requiresBuild` (pnpm): a new package that runs code on install, or a new version of an existing one that suddenly does. Not for a lockfile that is added as a whole or migrated to another `lockfileVersion`. Scripts in your own `package.json` are `autostart/npm-lifecycle` |
| `supply-chain/similar-name` | warn | a new dependency whose name differs from an existing direct dependency of the same project by one inner character, two swapped characters, separators (`-`, `_`, `.`), case, or a scope one character off. Compared only against your own packages, no list of popular names; `@types/*` and a trailing extra character (`vue`/`vuex`) do not count |
| `supply-chain/lock-without-manifest` | info | a lockfile changes package entries but no `package.json` (or `pnpm-workspace.yaml`) in the same project tree changes. Normal for lockfile-only security updates, hence only a note |
| `config/changed`, `config/invalid` | block | the PR changes `.schleuse.json`, or the base branch's configuration is invalid or unreadable; see [Configuration](#configuration-schleusejson). Not configurable |
| `check/incomplete` | warn / block | something could not be checked: GitHub omitted a diff and the blob could not be read, the 3 000-file limit was hit, more than 300 blobs, a changed workflow, `tasks.json` or agent configuration that could not be loaded whole, an `.npmrc` or `.yarnrc*` without a diff or renamed that could not be loaded, a code file larger than 5 MB, a file whose content makes a rule stop with an error, fewer files returned than the PR reports. Block when the unchecked part is code, an `.npmrc`/`.yarnrc*` or a font, when a rule stopped with an error or when the file list is truncated, warn when it is only images or the end of a generated JSON or YAML file over 5 MB (a lockfile, or data in `dist/`, `build/`, `out/`, `vendor/`). Built JavaScript over 5 MB blocks like any other code. |

The `supply-chain/*` rules read only the diff of manifests and lockfiles (the exception for `.npmrc` and `.yarnrc*` is in the table), plus the head version of a changed `package.json` (≤ 1 MB, counted against the 300-blob and 50 MB limits) to rebuild its base exactly; they make no registry requests. When a lockfile or manifest has no diff, or a changed line cannot be tied to a package because the diff context is too short, the run reports a `check/incomplete` warning (*not checkable*) instead of guessing. Lockfile entries are paired across all hunks of a file, so moving an entry while changing it does not hide the change. In a `scan` only `supply-chain/registry-redirected` applies. Known false alarm: a new package from a private mirror gets a `source-changed` warning when the diff context does not show that the lockfile already uses that mirror. False alarms on real PRs: see the [field test](#field-test-2026-12-27). In an extra check of 65 merged PRs, 40 of them picked by title because they touch workflows, tasks or agent configuration, there was no block and 9 PRs had a warning (6 of them `autostart/agent-config`). The list of those PRs was not kept, so unlike the field test this check cannot be repeated.

One finding per file and rule, keeping the highest severity. Findings carry a sanitised 160-character excerpt. File names, excerpts and reasons are cleaned before they reach your terminal, the job summary or the comment: control and bidi characters are removed, line breaks become `␊`, Markdown syntax is escaped or wrapped in code spans, and in the job log of GitHub Actions (the action, or the command line tool in a workflow of your own) both forms of a runner command (`::` at the start of a line, `##[` anywhere) are broken up with an invisible character, so text from a PR cannot issue workflow commands (unit test and the runner's source, not tried in a live run). Comments are truncated below GitHub's 65 536-character limit, the job summary only near its own limit of 1 MiB; the job log lists every finding. Only Schleuse's own bot comment is ever updated.

## Configuration: `.schleuse.json`

A project can tune the gate with a `.schleuse.json` in the repository root (example: [`examples/schleuse.json`](examples/schleuse.json)). Validate it with `node bin/schleuse.mjs config check [file]`, see what is in effect with `config show [file]` (`--base <ref>` reads it from the merge-base instead of the working tree).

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

**Order of precedence** for the fail threshold: Action input `fail-on` / CLI `--fail-on` (if set) > `failOn` in `.schleuse.json` > `block`. Without a file nothing changes.

### Names before the switch to English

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

### Threat model

A gate that a pull request can reconfigure is no gate. So:

1. **The configuration is read from the base, never from the code under review.** In the Action via the API at the target commit (`base.sha`), locally from the merge-base (`--base <ref>`).
2. **A PR that touches `.schleuse.json`** (edits, creates, deletes or renames it) gets its own finding `config/changed` at level block, with a list of every loosening it contains (rules lowered, raised thresholds, later `failOn`, new exceptions). The change has no effect on that run; a maintainer reads it and merges it separately.
3. **Protected rules cannot be turned off or lowered**, neither one by one nor by family: `appended/padding`, `appended/global-tag`, `disguise/magic-bytes`, `autostart/vscode-task`, `project/workflow-pwn-request`, `check/incomplete` and every `marker/*` that blocks (all but `marker/blockchain-dead-drop` and `marker/polinrider-eth-*`). They are the rules with the highest hit severity, and none of them blocks a good case in the [self-test corpus](docs/METRICS.md); if one fires, the answer is to look, not to dial it down. The only way to silence one is an exception that names the rule exactly and the path, with a `reason`. An exception without `rule` or with a family never covers them.
4. **Nothing disappears silently.** Every finding removed by an exception or by `off` is listed in the console, the job summary, the comment and the SARIF file (`suppressions`) as "suppressed because: …" with its reason; downgraded findings say what they were. The summary and the comment list the first 100 and say how many more there are; the console (the job log) and the SARIF file list all of them.
5. File names that contain control or bidi characters never match an exception, and the `config/*` findings cannot be configured at all.

What this does not stop: an exception is trusted once a maintainer has merged it, so an attacker can still put a payload under an excepted path in a later PR. That is why exceptions are narrow by design (rule plus path), visible in every report, and protected rules need a named exception.

## Self-test: hit rate and false alarms per rule

```sh
node bin/schleuse.mjs selftest                        # table per rule, exit 1 on an unmarked miss or false alarm
node bin/schleuse.mjs selftest --rule 'appended/*'    # one rule or family
node bin/schleuse.mjs selftest --format md --date 2026-12-27 > docs/METRICS.md
```

Every rule runs against a bundled corpus in [`korpus/`](korpus/): one folder per case with a `fall.json` (id, `boese` = bad or `gut` = good, expected rules, reason; names and reasons are in German) and the diff as a fixture (`kopf` adds the whole file after the change, for rules that read more than the diff). *Bad* cases reproduce only the **shape** of known attacks (padding, appended block, auto-run entry); the payload is an inert placeholder such as `console.log('platzhalter')`, and a hygiene check in `npm test` rejects execution calls, addresses outside reserved example domains, and Base64 or escape runs that decode to text. *Good* cases are harmless changes that are easy to confuse: minified files, build configs, long data lines, editor tasks, translations, lockfile updates. Rates always come with their counts. Known limits of a rule are marked in the case (`bekannt`, with the severity for a false alarm) and listed, not hidden; they count in the rates but do not fail the run. If one disappears or a known false alarm changes severity, the self-test fails until the corpus is updated. The current numbers are in [docs/METRICS.md](docs/METRICS.md); `npm test` checks that the file matches the corpus. They say the rules catch the shapes they were built for, not that unknown attacks are caught.

<a id="field-test-2026-11-01"></a>

## Field test (2026-12-27)

Measured with the rules of version 1.1.0. The checks added since then ([changelog](CHANGELOG.md), *Unreleased*) can find more; the test has not been repeated with them.

How often does Schleuse complain about ordinary pull requests? The 100 most recently opened merged PRs of five projects, 500 in total, checked through the GitHub API, the way the action does it. Each PR counts once, under its highest severity:

| Project | PRs | by bots | from forks | files | block | warn | info only | no finding |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| vercel/next.js | 100 | 0 | 1 | 978 | 0 | 0 | 0 | 100 |
| tailwindlabs/tailwindcss | 100 | 0 | 54 | 418 | 0 | 1 | 0 | 99 |
| shadcn-ui/ui | 100 | 71 | 0 | 443 | 0 | 6 | 20 | 74 |
| nestjs/nest | 100 | 42 | 55 | 372 | 1 | 0 | 7 | 92 |
| prisma/prisma | 100 | 0 | 0 | 6863 | 0 | 4 | 0 | 96 |
| **total** | 500 | 113 | 110 | 9074 | 1 | 11 | 27 | 461 |

- **1 of 500 PRs would have been blocked, wrongly.** nestjs/nest#18892 adds the project's own scanner against PolinRider, and that file contains one of the markers as a search pattern.
- **11 of 500 PRs got a warning at most.** In 9 of them GitHub returned no diff for a large `pnpm-lock.yaml`, so Schleuse says *not checkable*. One is a workflow file changed from a fork, one a package name that resembles another one (`@ui-sdk/react` and `@ai-sdk/react`; a false alarm).
- **27 of 500 PRs got only an info**: Dependabot or Renovate updated a lockfile without its `package.json`.

Every finding with its classification is in [docs/FIELD-TEST.md](docs/FIELD-TEST.md). `node scripts/feldtest.mjs run --check` repeats the test from the stored PR list, through git instead of the API; git also has the large diffs, so there it is 1 block, 2 warnings and 28 infos. A second run from fresh clones on the same day gave the same findings for all 500 PRs.

Limits: five JavaScript and TypeScript projects, 113 PRs by bots, 110 from forks. Among the 9,074 changed files `disguise/magic-bytes` had only one to check, a `.woff2` (counted separately in the clones, not part of the stored results), so this says next to nothing about its false alarms. In the first, smaller test on 1 November 2026, with the rules of that time, 31 merged PRs were clean, 6 of them adding `.woff2` fonts; the list of those PRs was not kept, so that test cannot be repeated.

**Known attacks.** Three documented PolinRider PRs (prisma/prisma-examples#8391, neutralinojs/neutralinojs#1602, omar-dulaimi/prisma-zod-generator#363) are all blocked, checked again on 2026-12-27. They were known while the rules were built (the padding thresholds of `appended/padding` were measured on real PolinRider PRs, see above). This shows that the rules catch the cases they were tuned on; it is not a detection rate, and new variants are untested.

## What it does not do

- It does not execute, install or parse the PR's code semantically. A payload split across many short lines without padding would need a different detector.
- GitHub returns at most 3 000 changed files per PR and omits diffs for very large files. Code files without a diff are fetched whole (up to 5 MB) and checked; the same goes for `.npmrc` and `.yarnrc*`. If that fails, it becomes a `check/incomplete` finding (block for these files and for fonts, warn for images, for a generated JSON or YAML file over 5 MB, and for a manifest or lockfile whose dependencies could not be compared). **Other file types without a diff** (`.go`, `.css`, `.svg`, `Makefile`, `.exe`, …; git also counts a text file with a NUL byte as binary and shows no diff) are not read. They only get a note in the report, which does not change the exit code.
- A clean result means *none of the known shapes*, not *safe*.
- It is not a replacement for scanning your own machine or organisation after an infection; see [wormward](https://github.com/0fatihyildiz/wormward) and the [OpenSourceMalware dossier](https://github.com/OpenSourceMalware/PolinRider) for that.

## Development

```sh
node --test test/*.test.mjs
```

The shell has to expand `test/*.test.mjs` on Node 20. Newer versions (21 and up) also do it themselves, which matters on Windows.

Test fixtures are synthetic: they reproduce the *shape* of the payloads (padding, line length, entropy, tokens, tag syntax), never working code. Modules: `lib/diff.mjs` (patch parsing), `lib/regeln/*` (one file per rule family, pure functions over added lines and blob bytes; `ganz.mjs` rebuilds the state before the PR for files that are read whole), `lib/lieferkette/leser.mjs` (tolerant line-based readers for manifests and lockfiles from a diff), `lib/github.mjs` (API client with injectable `fetch`), `lib/pruefung.mjs`, `lib/git.mjs` (sandboxed git child process) and `lib/lokal.mjs` (local `diff`/`scan`: git → API-shaped file list), `lib/konfig/*` (pattern matching, schema, applying rules and exceptions, change detection, `config` commands, old German names), `lib/bericht/*` (console, Markdown, SARIF, JSON), `lib/selbsttest/*` (corpus loader, hygiene check, evaluation, reports for `selftest`), `bin/action.mjs`, `bin/schleuse.mjs`, `scripts/feldtest.mjs` (the field test; not part of the action).

## Credits

Indicators and campaign analysis: [OpenSourceMalware](https://opensourcemalware.com) PolinRider dossier and follow-up issues. The API-only, no-checkout design follows the hand-written PR content guard the NestJS maintainers published. MIT.
