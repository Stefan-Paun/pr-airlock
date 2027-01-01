# Changelog

## Unreleased

### Added
- `schleuse prs owner/repo` checks all open pull requests of a repository and prints an overview, worst first (`--limit`, `--json`, `--md`). A pull request that could not be checked is listed with the reason and never counts as clean.
- `schleuse --version` prints the version.
- The SARIF report gives every finding a fingerprint that does not depend on the line number, and every rule its usual level and a `security-severity` (from the highest level it can report), so GitHub code scanning can recognise and sort findings.

### Changed
- A request to the GitHub API that gets no answer for 30 seconds is cut off; before, it could hold up a run for minutes. Reads that fail on the way are repeated up to three times instead of two and follow `Retry-After`. After five minutes lost to such failures a run no longer repeats anything and waits at most 5 seconds per request.

### Fixed
- File names with spaces, `%`, `#` or brackets (`app/[slug]/page.tsx`) are valid addresses in the SARIF report. Before, such a finding could point to the wrong file.

## 1.2.0

### Upgrading from 1.1.0
- Rule ids, options, output fields and the format of `.schleuse.json` stay the same. The checks are stricter, so a PR that passed with 1.1.0 can now be reported or blocked.
- If you copied an example workflow, add `edited` to its `types`. The check then also runs when the target branch of a PR changes.
- A family in `rules`, such as `"disguise/*": "block"`, now raises protected rules too.
- If a newer push arrives while a run reads the PR, that run ends with an error and judges nothing. The new push has its own run.

### Changed
- `appended/padding` also finds padding that is interrupted by a few other characters, made of empty lines, or repeated in front of many short pieces of code, and it now looks at every text file with a diff, not only at files with a known code extension (`Makefile`, git hooks, `.rs`, `.go` and so on; prose and data such as `.md` and `.csv` get a warning at most). Before, these forms passed without a finding.
- A file that a PR renames is read whole when the new name brings in more rules, for example when a text file becomes a script or a config file. Before, its old content was not looked at, because the diff of a rename does not show it. A `package.json` or lockfile that only comes into being by a new name is reported as not checkable.
- Findings are listed by level, `block` first, in every report. Before, many warnings could push a block out of the shortened comment on a PR. The console ends with one line that says whether the check passed, and shows the same excerpt only once per line of code.
- The example workflows also run when the target branch of a PR changes (`edited`). Before, a PR that had passed against a branch with a looser configuration kept its result. If you copied an example, add `edited` to its `types`.

### Documentation
- `SECURITY.md` says how to report a way around the gate privately, `CONTRIBUTING.md` how to change a rule, with a list of the German words in the code.
- The README is less than half as long. Rules, workflow, command line and configuration have their own pages in `docs/`, and a drawing shows what a poisoned pull request looks like. A test follows every link and checks that every rule is described.
- The README and the field test page say that an AI assistant classified the findings, not a person.
- The field test was repeated with the current rules, through git and through the GitHub API: the same findings for all 500 pull requests.

### Fixed
- An `.npmrc` or `.yarnrc*` without a diff (NUL byte, very large) or renamed into place is now read whole. Before, a redirected registry in it passed without a finding.
- A second `resolved` or `integrity` in the same lockfile entry no longer hides a changed source, and an address added to an npm entry that had none is compared too (another host warns, git and plain `http` block).
- `resolved` and `integrity` in an unusual layout in `package-lock.json` (escaped key, two fields on one line, odd indentation) are read or reported as not checkable, and a lone carriage return in an `.npmrc` no longer hides the setting behind it.
- `appended/padding` looks at the first long run of whitespace in a line, not only the longest. Before, a second, longer run at the end of the line hid the code between them.
- `disguise/magic-bytes` no longer trusts the signature alone: `wOF2`, `wOFF`, `true`, `OTTO` and `GIF89a` are printable, so a script could start with them. `.eot` files are checked too.
- `diff`, `scan` and `--base` no longer let git fetch missing objects. Before, a repository whose `.git/config` marked it as a partial clone could make git start a program named there. That needs a `.git` folder from someone else (an archive, a shared folder); a normal `git clone` does not copy `.git/config`.
- A prepared file can no longer abort the whole check (exit code 2, no report). If a rule stops with an error on one file, that file is a `check/incomplete` block and all other findings stay in the report.
- `files` names a file by its path from the repository root, always with `/`. Before, rules for certain paths (`.vscode/tasks.json`, workflows, agent hooks) did not match when it was called from a subfolder, or on Windows. Outside a git repository a note says that names count from the current folder. (Windows paths are covered by unit tests; nothing was run on Windows.)
- Files without a diff whose type no rule reads whole (`.go`, `.css`, `Makefile`, `.exe`, …) are always named in a note. Before, a file that git or GitHub treats as binary was skipped without a word. A `package.json` without a diff is always reported as `check/incomplete`.
- `config/changed` lists every lowered rule. Before, setting `autostart/npm-lifecycle` (or `autostart/*`) to `warn` was reported as "Nothing loosened", although it lowers the block for `curl … | sh` in an install script.
- `autostart/npm-lifecycle` finds install scripts of any length. Before, a command of more than 300 characters was skipped without a finding. JSON escapes and a second script on the same line are read too.
- `project/workflow-pwn-request` and `autostart/vscode-task` no longer block harmless changes only because the right words are in the added lines: a workflow that checks out the base and passes the PR head to a script as a value, or a task that was already there and is only indented differently. New in turn: `git checkout "$SHA"` and similar in a `pull_request_target` workflow that mentions the PR head is reported.
- `project/workflow-pwn-request` ignores comments everywhere. Before, `# never on pull_request_target` could block a harmless workflow whose content could not be read whole. New in turn: `git clone` of the PR's repository or branch, and git commands continued with a backslash, are reported.
- `project/workflow-pwn-request` reads more ways to fetch the PR head: options before the subcommand (`git -C . fetch`, `gh -R a/b pr checkout`), `git worktree add`, `git remote add` and `git clone` with a variable, tarball downloads, commands folded over several lines, and the PR head as `ref:` of another action or a reusable workflow. In `ref:` and `repository:` of a checkout, every expression that is not known to be harmless now counts as unclear (`matrix.*`, `vars.*`, `fromJSON(…)`).
- `autostart/npm-lifecycle` and `autostart/pipe-to-shell` recognise more ways to run a download: `| sudo bash`, `| /bin/sh`, `sh -c "$(curl …)"`, `bash <(curl …)`. Before, these were only a warning in `package.json` and nothing in scripts and workflows. An install script whose name and command are on different lines is found too.
- `appended/global-tag` also matches `globalThis`, backticks and `global['r']=require` at the end of a line without a semicolon.
- `appended/huge-line` and `appended/global-tag` treat `.eslintrc.js` and other `.*rc.js`, `*.conf.js` and `.pnpmfile.cjs` as config files (block instead of warn), and a config file in `build/` is no longer skipped.
- A code file over 5 MB in `dist/`, `build/`, `out/` or `vendor/`, or named `*.min.js` or `*.bundle.js`, is now a `check/incomplete` block, as the README said. Before, it was only a warning, although its end had not been read. Lockfiles and other generated JSON or YAML stay at warn.
- `config/changed` lists every loosening. Before, the list stopped at 30 entries without saying so, and many new exceptions could hide a raised threshold or a later `failOn`; the exceptions now come last. Other findings with more than 30 details say how many are left out.
- The console lists every suppressed finding. Before, it stopped at 50.
- `scripts/feldtest.mjs` also runs when the clone is reached through a symlink (on macOS everything under `/tmp`). Before, it did nothing and ended with exit code 0, so `run --check` looked passed.
- `diff`, `scan` and `--base` say why git cannot read the folder: git not found, not a folder, not a git repository, no commits yet, or a repository that belongs to another user. Before, all of these were `Revision not found: "HEAD"`.
- One network error no longer blocks a clean PR: reading from the GitHub API is repeated up to two times after a connection error or a status of 500, 502, 503 or 504 (at most ten times per run; comments are never sent twice). The message names the host and the cause, such as `Could not reach api.github.com (ENOTFOUND)`, instead of `fetch failed`.
- `config show --base` and `files --base` stop with an error (exit code 2) when `.schleuse.json` is in the merge-base but git cannot read it, and `scan` reports `config/invalid`. Before, an unreadable configuration was treated like a missing one, so the defaults applied without a word.
- The action judges only the commit its run was started for, and `pr` stops if the head changes while the file list is read. Before, a run could carry the result of a newer push without a word. The report, the comment and the console name the commit.
- Text from a PR can no longer issue runner commands in the job log through the old form `##[command]`, which the runner accepts anywhere in a line. Before, only `::` at the very start of a line was neutralised, so an excerpt could switch off the error annotation that follows it. The exit code was not affected.
- One prepared long line can no longer keep `marker/polinrider-propagation` busy for minutes. Before, the time grew with the square of the line length, so a single file could run the job into its timeout without a report.
- Two files whose names differ only in invisible characters (or only after 300 characters) no longer share one finding. Before, an exception for the clean name could hide the finding of the other file. Excerpts and reasons lose bidi characters too, as the README said; before, only file names did. Messages about a faulty `.schleuse.json` show them as `?`.
- A family in `rules` now raises protected rules as well: `"disguise/*": "block"` also lifts the warnings of `disguise/magic-bytes`. Before, they stayed at warn without a word. Lowering them is still impossible, and taking such a line out is listed as a loosening in `config/changed`.
- `diff` and `scan` say when they leave out a submodule, as the README said. Before, submodules were skipped without a word.
- `diff` and `scan` say what to do in a shallow or partial clone. Before, the messages were `git merge-base failed: exit code 1` and `Unexpected git output (ls-tree)`. In a shallow clone `files --base` and `config show --base` give the same advice, and they report a revision that does not exist as `Revision not found`. Before, both cases read `No merge-base found`.
- A clone with `core.autocrlf=true` (the default of Git for Windows) keeps LF line endings, so `npm test` passes there. Tried with that setting on macOS, not on Windows.
- `selftest` ignores `.DS_Store`, `Thumbs.db` and `desktop.ini` in the corpus. Before, opening `korpus/` in the macOS Finder could make it stop with exit code 2.
- A report path that cannot be written (`--json`, `--md`, `--sarif`) no longer discards the result: the findings are printed first, then the message names the option and the path. The exit code stays 2. In the action, a `sarif` path in a folder that does not exist no longer keeps the comment on the PR from being posted or updated.
- One prepared long line in an `.npmrc` or `.yarnrc*` can no longer keep the check busy: the time now grows with the length of the line, not with its square.
- The threshold `padding` works below 40 too. Before, `.schleuse.json` accepted values from 20, but shorter runs of whitespace were never looked at.
- `disguise/magic-bytes` finds a GIF, MP3 or WebP file that is a script at the same time: the signature followed by a comment or an assignment, with NUL bytes in it.
- The command line tool breaks up runner commands (`::` and `##[`) in its output when it runs in a GitHub Actions workflow, like the action does. Before, `schleuse diff` or `scan` in a workflow of your own printed text from a PR without that.
- `autostart/pipe-to-shell` also finds `eval "$(curl …)"` and `source <(curl …)`.
- A `.vscode/tasks.json` that is a symlink is reported (`autostart/vscode-task`, warn). Before, a PR could point it at another file without a finding: GitHub shows only the target path as text, and `diff` and `scan` only counted it.

## 1.1.0

### Upgrading from 1.0.0
- **Rule ids and output are English now** (for example `tarnung/magic-bytes` → `disguise/magic-bytes`), and so are the field names of `--json`. If you filter code scanning alerts by rule id or read the JSON, switch to the new names; the README has a table.
- There are more rules, and some checks are stricter. A PR that passed with 1.0.0 can now be reported or blocked.
- A truncated file list is now `block`: if GitHub returns fewer files than the PR has, the gate stays closed.
- Public repositories: since 2 December 2026 GitHub blocks `pull_request_target` by default. The README describes the event policy it needs and an alternative with `pull_request`.

### Added
- `.schleuse.json`: change the severity of rules, turn them off, set exceptions and thresholds. It is read from the base branch only, so a PR cannot loosen its own check; a PR that changes it is reported (`config/changed`). `schleuse config` checks and shows it.
- `fail-on` can come from `failOn` in `.schleuse.json`. Without either, `block` still applies.
- Local commands `schleuse diff` and `schleuse scan`, which work without the GitHub API.
- Rules `supply-chain/*`: lockfile sources that change, redirected registries, dependencies straight from git or a URL, new install scripts, names close to an existing dependency, lockfile changes without a manifest change.
- Rules `autostart/agent-config`, `disguise/invisible` and `disguise/chain-loader`, and Ethereum markers. They warn, they do not block.
- `schleuse selftest`: runs the rules against a corpus of defused bad cases and harmless look-alikes. Results are in `docs/METRICS.md`.
- A repeatable field test over 500 merged PRs, described in `docs/FIELD-TEST.md`.

### Changed
- Workflow files and `.vscode/tasks.json` are read whole and compared with their state before the PR, so a PR that adds only the missing dangerous line is noticed too.
- A plain `tsc --watch` task that runs on folder open is only a warning, unless the PR can change which `tsc` runs.
- The job summary contains the full report.
- If the API limit is used up and resets only much later, the command stops at once with a clear message instead of waiting for minutes.

## 1.0.0

- First release: GitHub Action and command line tool.
