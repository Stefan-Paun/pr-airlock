# Rules

What each rule looks at, when it blocks, and what it does not see. The [README](../README.md#what-it-checks) has the short version. Hit rates on the bundled test cases are in [METRICS.md](METRICS.md), false alarms on real pull requests in [FIELD-TEST.md](FIELD-TEST.md).

**Levels.** `block` fails the run, `warn` and `info` only appear in the report. You can move that threshold with `fail-on`, and most levels with [`.schleuse.json`](CONFIGURATION.md). A rule reports each file once, at the highest level it found there.

**Execution tokens** are words that a hidden loader can hardly do without: `fromCharCode`, `eval(`, `atob(`, `child_process`, `require(`, `.split(` and similar. **Entropy** measures how evenly the characters of a text are spread; obfuscated code is above that of prose.

**Renamed files.** Most rules look at the lines a PR adds, and a pure rename adds none. If the new name brings in more rules (a text file becomes code, a script becomes a config file), the whole content is read and counts as new.

Contents: [appended code](#appended-code-appended) · [known markers](#known-markers-marker) · [disguised files](#disguised-files-disguise) · [autostart](#autostart-autostart) · [project files](#project-files-project) · [supply chain](#supply-chain-supply-chain) · [configuration and gaps](#configuration-and-gaps-config-check) · [how findings are shown](#how-findings-are-shown)

## Appended code (`appended/*`)

### `appended/padding`

**Block; warn when there is no execution token and only the entropy is high.** Code that whitespace pushes out of view:

- an added line with 120 or more whitespace characters *inside* it (spaces, tabs, NBSP, em-space, ideographic space, BOM), followed by 200 or more characters of code. Other characters in between, such as a short comment, do not end the gap as long as whitespace clearly outweighs them;
- an added line with 200 or more whitespace characters in front, followed by as much code. Empty lines directly before it count too;
- several lines that each hide a shorter piece of code this way, if the pieces add up to 200 characters and contain an execution token.

Measured on real PolinRider PRs: 507 or 2,000 spaces, then 5,000 to 22,000 characters on one line.

It applies to every text file with a diff, also without a known extension (`Makefile`, `.husky/pre-commit`). Two kinds of files are judged more mildly:

- **Prose and data** (`.md`, `.mdx`, `.txt`, `.csv`, `.svg` and similar): a warning at most, and only with an execution token, because padded table columns are normal there. A long table cell with code in it, behind a very wide column, can cause a false warning.
- **Generated files** (`dist/`, `vendor/`, `*.min.js` and similar): only one unbroken run of whitespace inside a line counts, because boxes and banners in a bundle look like an interrupted gap.

### `appended/huge-line`

**Block in config files, warn elsewhere.** One line of 1,500 or more characters with an entropy of at least 4.3 and two or more execution tokens.

Config files are the ones a tool loads by itself, recognised by name: `*.config.js`, `.eslintrc.js` and other `.*rc.js`, `*.conf.js`, `.pnpmfile.cjs`, `webpack.*.js` and similar.

Skipped for generated and third-party files: `dist/`, `out/`, `vendor/`, `.next/`, `node_modules/`, `build/` (except config files in it), `*.min.js` and `*-min.js` (also `.mjs`), `*.bundle.js`, lockfiles, source maps, snapshots. Not covered: built code that a PR only moves out of such a folder.

### `appended/global-tag`

**Block, or warn in an ordinary source file without further signs.** Two things PolinRider loaders write:

- the version tag of every known variant (`global['!']='8-270-2'`, `global.o='5-3-235-du'`, `global.i='A10-…'`): a key of at most two characters and a value shaped like a version;
- the way back to CommonJS in ESM files, `global['r']=require`, with or without a semicolon.

`globalThis` and backticks count the same. `global.TZ = 'UTC'` in a test setup does not match.

## Known markers (`marker/*`)

**Block; `marker/blockchain-dead-drop` and `marker/polinrider-eth-*` warn.** Literal indicators from the [OpenSourceMalware dossier](https://github.com/OpenSourceMalware/PolinRider) and later reports: markers of variants 1 to 3, shuffle seeds (only in context), decoder names, XOR keys, TRON and Aptos dead-drop addresses, command-and-control hosts, and `temp_auto_push.bat` including the `GIT_AUTHOR_DATE` variant. The Ethereum addresses come from SafeDep's reports of [30 September](https://safedep.io/blog/polinrider-ethereum-c2-github-repositories) and [24 November 2026](https://safedep.io/blog/polinrider-python-loader-ethereum-calldata).

A file named `config.bat` blocks in the repository root. In a subfolder it blocks only if an added line fits the campaign (git push or commit, forged commit dates, a download, `node`, PowerShell) or the content is unknown, and warns otherwise.

The attacker has already changed the markers twice. They catch today's variants; the shape rules are there for the next one.

## Disguised files (`disguise/*`)

### `disguise/magic-bytes`

**Block when the content is text or looks like JavaScript, warn when it is merely another binary format** (a PNG named `.ico`). A `.woff2`, `.ttf`, `.eot`, `.png`, `.jpg`, `.webp` and similar

- whose first bytes are not that format, or
- that has the right signature followed by plain text (`wOF2=0;…` is valid JavaScript), by a comment or an assignment (`GIF89a/*…`, which stays a script even with NUL bytes in the comment) or, for WOFF, TTF and OTF, by fields no real font has.

`.llf`, a fake font extension named in the [CSA note of 29 November 2026](https://labs.cloudsecurityalliance.org/wp-content/uploads/2026/11/CSA_research_note_polinrider_github_repo_poisoning_20261129-csa-styled.pdf), must start like a real font.

Only the first 256 KB of a binary file are read for this rule. At most 300 files and 50 MB are loaded per PR, riskiest first (code, then fonts, images last).

### `disguise/data-after-end`

**Warn when text or code follows the end of an image or font, info when it is other data.** The rule reads the structure of `.png`, `.gif`, `.webp`, `.jpg`, `.jpeg`, `.woff`, `.woff2`, `.ttf`, `.otf` and `.llf` files (chunks, segments or the length in the header), nothing is decoded. Behind the end that this structure gives,

- NUL bytes and up to 16 other bytes are fine;
- an execution token, or 200 or more printable characters that make up most of the rest, is a warning;
- anything else is an info with its size. Some cameras and phones append data of their own to a JPEG.

It never blocks for now: there is no experience with false alarms yet. Only data *behind* the end counts. What sits inside the format (metadata, extra chunks or tables) is not judged.

Files of 256 KB or more are loaded a second time, up to 2 MB each and at most 40 files and 20 MB per run, fonts first. This budget is separate from the one for code, and it is the same for `pr`, `diff`, `scan` and `files`. When a file is larger, cut off or damaged, was not loaded, or the budget is used up, the report has a note "End of file not checked" with the file name (at most 30 names per reason). A file larger than 2 MB still gets a warning when text or code follows the end within the part that was read; other data behind the end is then covered by the note only. Empty files, Git LFS pointers and files whose first bytes do not fit are left to [`disguise/magic-bytes`](#disguisemagic-bytes).

### `disguise/base64-block`

**Warn.** A Base64 run of 2,000 or more characters in a source file that is not a data-URL image.

### `disguise/invisible`

**Warn.** 16 or more invisible characters in a row (variation selectors, tag characters, private use area, zero-width characters, Hangul fillers), the way [Glassworm](https://www.aikido.dev/blog/glassworm-returns-unicode-attack-github-npm-vscode) hides code in a string that looks empty. Emoji, flags, Persian text and icon-font tables stay below that. Not covered: a payload that mixes in visible characters.

### `disguise/chain-loader`

**Warn.** Added code that reads a blockchain transaction, decodes hex to text and starts code or a process: the shape of the Python loader SafeDep found in 375 repositories. All three parts must be in the added lines, unencoded. Not covered: the TypeScript variant, which Base64-encodes its method names.

## Autostart (`autostart/*`)

No rule of their own yet: `script-shell` or `node-options` in an `.npmrc`. Padding, known markers and downloads into a shell are reported there like in every other file. Read changes to them yourself.

The rules from `autostart/devcontainer` on to `autostart/native-build` do not judge whether a command is harmless. They show that something will start by itself, and when. A file that is moved, renamed or copied to one of these places is always reported, and so are one without a diff and, in `diff` and `scan`, a symlink with such a name. Secrets in addresses and assignments are blanked out as far as the rules recognise them.

### `autostart/vscode-task`

**Block, or warn for a plain TypeScript watcher.** `.vscode/tasks.json` with `runOn: folderOpen` and a command. A changed file is read whole and compared with its state before the PR: adding only `runOn` to an existing task blocks, and so does changing only the command of a task that already runs on open. An unrelated new task does not.

It is only a warning when the single command is a plain watcher (`npx tsc --watch` and close variants). It stays at block with

- any `args`, `options`, per-OS override, second command, comment or escape sequence;
- `yarn tsc` or `pnpm tsc` without `exec`, because they run a `package.json` script of that name first;
- a PR that also touches, by file name, something that can change which program `tsc` is: `package.json`, a lockfile, `.npmrc`, `.yarnrc*`, `.yarn/`, `.pnp.*`, `.pnpmfile.cjs`, `pnpm-workspace.yaml`, `node_modules`, `.vscode/settings.json`, or its own `tsc`.

`scan` lists the whole repository, so there any `package.json` keeps it at block. A `tasks.json` that is a symlink is a warning, because its target is not followed. Not covered: such a redirect that was in the repository before the PR.

### `autostart/vscode-settings`

**Warn.** A workspace setting that turns on automatic tasks.

### `autostart/idea`

**Warn.** JetBrains startup configuration.

### `autostart/agent-config`

**Warn.** Configuration that makes an AI coding agent run something by itself, if the PR adds or changes it:

- hooks, helper commands, `statusLine` and MCP approvals in `.claude/settings.json`;
- servers with a `command` or `headersHelper` in `.mcp.json` and `.cursor/mcp.json`;
- `.cursor/hooks.json`, and install and start commands in `.cursor/environment.json`;
- any script under `.claude/hooks/` or `.cursor/hooks/`.

Permissions, servers given only as a URL and entries that were there before are not reported. Both tools have their own trust checks; this rule shows the entry before anyone opens the project. Not covered: hooks in the front matter of skills and agents, scripts that a hook calls elsewhere, other agents.

### `autostart/devcontainer`

**Warn.** A `devcontainer.json` (also `.devcontainer.json` and in subfolders of `.devcontainer/`) with a new or changed `initializeCommand`, `onCreateCommand`, `updateContentCommand`, `postCreateCommand`, `postStartCommand` or `postAttachCommand`. The report says when each one runs. `initializeCommand` comes first and is pointed out, because it runs on your own machine and not in the container. Commands in comments, empty commands, and a changed image, feature or port are not reported.

The rule compares what the diff shows of the file before and after the PR. Not covered: a change inside a long command that spans several lines, when the name of the command is not in the diff.

### `autostart/code-workspace`

**Warn.** A `*.code-workspace` file with a task that has `runOn: folderOpen`, or with the setting `task.allowAutomaticTasks: "on"`. These files hold the same blocks as `.vscode/tasks.json` and `settings.json`. A changed command of such a task counts too, as long as the diff shows the command and `runOn` together. Not covered: a changed task that such a task only calls through `dependsOn`. A list of folders, other settings and tasks that someone starts by hand are not reported.

### `autostart/direnv`

**Warn.** A new or changed `.envrc` in any folder. direnv runs it as a shell script whenever someone enters the folder in a terminal. It asks for `direnv allow` after every change, so read the file before you answer.

### `autostart/git-hooks`

**Warn, only for changes (not in `scan`).**

- A new or changed file under `.husky/` or `.githooks/`, except `.gitignore`, `.md` and `.txt`.
- New or changed lines in `lefthook.yml` (also `.yaml`, `.toml`, `.json`, with a leading dot or `-local`), except comments.
- In `.pre-commit-config.yaml`: a new `repo` as the source of hooks, a new or changed hook under `repo: local`, and a new or changed `entry` of any hook. A new `rev` alone, another hook from a source that was already there, and the file filters or the name of a local hook are not reported. A `repo` or key written in an unusual way (on the next line, with escapes or anchors) is reported as not read.

Not covered: a change to a local pre-commit hook other than its `entry`, when `repo: local` is not in the diff; new `additional_dependencies` of a hook from elsewhere; a hook that starts to run because a line such as `skip: true` or `stages: [manual]` was removed. Scripts that a hook calls elsewhere are not followed.

### `autostart/build-wrapper`

**Warn, only for changes (not in `scan`).** `gradlew` and `mvnw` download a build tool and run it. In `gradle/wrapper/gradle-wrapper.properties` and `.mvn/wrapper/maven-wrapper.properties` the rule reports

- a `distributionUrl` or `wrapperUrl` on another host than before, or on plain `http`. On GitHub, GitLab, Bitbucket, Maven Central and two storage services, where many people publish, another owner, package or bucket counts too. In a new file, everything except the Gradle servers and the packages of Maven itself counts;
- a `distributionSha256Sum` or `wrapperSha256Sum` that was removed, or replaced while the address stayed the same.

A new or changed `gradle-wrapper.jar` or `maven-wrapper.jar` is always reported, because nobody can read it in a diff. Gradle publishes the [checksums of its wrapper jars](https://gradle.org/release-checksums/). An update on the same host with a new checksum, a move from `http` to `https`, and a move to the official server are not reported. The report shows the host, and the owner or package where that matters, never the full address.

### `autostart/native-build`

**Info, only for changes (not in `scan`).** A newly added `binding.gyp`, with which npm runs `node-gyp` at every install even if `package.json` has no install script, or a newly added `build.rs`, which Cargo compiles and runs before the build. A `build.rs` somewhere below `src/`, `tests/`, `examples/` or `benches/` is taken for an ordinary module and not reported. Not covered: a build script with another name, set by `build = "…"` in `Cargo.toml`. Later changes to these files are not reported either.

### `autostart/npm-lifecycle`

**Warn; block if the command runs a download in a shell** (the forms of `autostart/pipe-to-shell`) **or contains `node -e`, `eval` or `base64`**, even in a harmless snippet. New or changed `preinstall`, `postinstall`, `prepare` and similar scripts of any length. The name and the command may be on different lines, as long as the diff shows both.

### `autostart/pipe-to-shell`

**Warn, info in documentation.** `curl … | sh`, also with `sudo`, `env` or a path (`| sudo /bin/bash`), `sh -c "$(curl …)"`, `bash <(curl …)`, `eval "$(curl …)"`, `source <(curl …)`; `iwr … | iex`, encoded PowerShell. All on one line. Not covered: a download that is saved first and run later.

## Project files (`project/*`)

### `project/workflow-pwn-request`

**Block, or warn if it is only possible.** A workflow that combines `pull_request_target` with a checkout of the PR head, so that outside code runs with the rights of the repository. A changed file is read whole and compared with its state before the PR: adding only the `ref:` line or only the trigger blocks, and so does renaming a file into the workflow folder. A risky checkout that was already there is not reported again.

It is a warning when a step may fetch the PR's code but the value does not show it:

- a `ref:` or `repository:` with any expression not known to be harmless, such as `env.*`, `matrix.*` or `github.head_ref`;
- the PR head as `ref:` of another action or a reusable workflow;
- `gh pr checkout`, or `git clone` of the PR's repository or branch;
- in a workflow that mentions the PR head: `git fetch`, `checkout`, `clone`, `worktree add` and similar, or a tarball download, with a variable (also as `git -C . …`).

That is a block when the added lines themselves contain the trigger, a checkout and the PR head. Comments never count. The file is read by indentation, not with a full YAML parser.

Not covered: a PR head that is only passed on as a value, to a script or to an action under a name other than `ref` or `repository`; a download whose whole address is in a variable; single files read through the API; what anchors, local actions and reusable workflows contain.

### `project/workflow-from-fork`

**Warn.** Workflow files changed from a fork.

### `project/gitignore-hide`

**Warn.** `.gitignore` entries the campaign uses to hide its scripts.

### `project/new-script-in-root`

**Warn.** A new `.bat`, `.cmd`, `.ps1`, `.vbs` or `.sh` in the repository root.

## Supply chain (`supply-chain/*`)

These rules read the diff of manifests and lockfiles, and the head version of a changed `package.json` (up to 1 MB) to rebuild its earlier state exactly. They make no registry requests. When a lockfile or manifest has no diff or only comes into being by a new name, or a changed line cannot be tied to a package because the diff context is too short, the run says so with a `check/incomplete` warning (*not checkable*) instead of guessing. Lockfile entries are paired across the whole file, so moving an entry while changing it does not hide the change. In a `scan` only `supply-chain/registry-redirected` applies.

### `supply-chain/source-changed`

**Block, warn for a new package.** In `package-lock.json` (v1 to v3, including one-line entries), `yarn.lock` (v1 and Berry) and `pnpm-lock.yaml` (v5 to v9, including tarball and git keys):

- an existing package resolves from a different host or scheme (other registry, git, `file:`, plain `http`);
- its integrity value changes while the version stays the same;
- a `version`, `resolved` or `integrity` is listed twice in one npm or Yarn entry, because npm uses the last value and a reader sees the first.

A new package from a host the lockfile did not use before is a warning, and so is such an address added to an npm entry that had none (git or plain `http` there blocks). `registry.npmjs.org` and `registry.yarnpkg.com` count as one registry. An upgrade from sha1 to sha512 and a new Yarn Berry `cacheKey` are not a change. Only the host is reported, never the full address.

Known false alarm: a new package from a private mirror gets a warning when the diff context does not show that the lockfile already uses that mirror. Not covered: another package or repository behind the same host, for example a different tarball on `registry.npmjs.org` or a fork on `github.com`.

### `supply-chain/registry-redirected`

**Block; warn for GitHub Packages and custom certificates; info for the public npm registry.** An added line in `.npmrc`, `.yarnrc` or `.yarnrc.yml` that points the registry or a scope at another host, uses `http`, turns off TLS (`strict-ssl=false`, `enableStrictSsl: false`) or checksums (`checksumBehavior: ignore`).

Without a diff (NUL byte, too large), or when the file was renamed or moved to this place, the whole file is read and every line counts as added. Reports show only the key and host of a registry line, never its path or credentials; token values in other lines are redacted.

### `supply-chain/direct-from-git-or-url`

**Warn.** A new or changed dependency in `package.json` (every dependency section on its own, plus `overrides`, `resolutions`, `pnpm.overrides`) given as a git URL, `git@host:` form, `user/repo` shorthand, HTTP tarball, or a `file:` or `link:` path outside the repository. `workspace:`, `npm:` aliases and paths inside the repository are fine.

### `supply-chain/install-script`

**Warn.** A package in the lockfile gains `hasInstallScript` (npm) or `requiresBuild` (pnpm): a new package that runs code on install, or a new version of an existing one that suddenly does. Not for a lockfile that is added as a whole or migrated to another `lockfileVersion`. Scripts in your own `package.json` are [`autostart/npm-lifecycle`](#autostartnpm-lifecycle).

### `supply-chain/similar-name`

**Warn.** A new dependency whose name differs from an existing direct dependency of the same project by one inner character, two swapped characters, separators (`-`, `_`, `.`), case, or a scope one character off. It is compared only with your own packages; there is no list of popular names. `@types/*` and a trailing extra character (`vue` and `vuex`) do not count.

### `supply-chain/lock-without-manifest`

**Info.** A lockfile changes package entries, but no `package.json` (or `pnpm-workspace.yaml`) in the same project tree changes. That is normal for lockfile-only security updates, hence only a note.

## Configuration and gaps (`config/*`, `check/*`)

### `config/changed` and `config/invalid`

**Block, and not configurable.** The PR changes `.schleuse.json`, or the configuration of the base branch is invalid or unreadable. See [CONFIGURATION.md](CONFIGURATION.md#threat-model).

### `check/incomplete`

**Something could not be checked:** GitHub left out a diff and the content could not be loaded, a limit was reached (300 files or 50 MB loaded per PR, 5 MB per code file, 3,000 files in the list), or a rule stopped with an error. It blocks when the unchecked part is

- code, an `.npmrc` or `.yarnrc*`, a font, a changed workflow, `tasks.json` or agent configuration that could not be loaded whole;
- a code file larger than 5 MB, built JavaScript included;
- a file whose content makes a rule stop with an error;
- the file list itself, cut at 3,000 files or shorter than the PR says.

It warns when it is only an image, the end of a generated JSON or YAML file over 5 MB (a lockfile, or data in `dist/`, `build/`, `out/`, `vendor/`), or a manifest or lockfile whose dependencies could not be compared.

## How findings are shown

Findings carry a cleaned excerpt of at most 160 characters. File names, excerpts and reasons are cleaned before they reach your terminal, the job summary or the comment: control and bidi characters are removed, line breaks become `␊`, Markdown syntax is escaped or wrapped in code spans.

In the job log of GitHub Actions (the action, or the command line tool in a workflow of your own) both forms of a runner command, `::` at the start of a line and `##[` anywhere, are broken up with an invisible character, so that text from a PR cannot issue workflow commands. This is covered by unit tests and by reading the runner's source; it was not tried in a live run.

Comments are cut below GitHub's limit of 65,536 characters, the job summary only near its own limit of 1 MiB. The job log lists every finding. Only Schleuse's own bot comment is ever updated.

## More about false alarms

[FIELD-TEST.md](FIELD-TEST.md) lists every finding on 500 merged pull requests. In an extra check of 65 merged PRs, 40 of them picked by title because they touch workflows, tasks or agent configuration, there was no block and 9 PRs had a warning (6 of them `autostart/agent-config`). The list of those 65 PRs was not kept, so unlike the field test this check cannot be repeated. The same goes for the first, smaller test on 1 November 2026: with the rules of that time 31 merged PRs were clean, 6 of them adding `.woff2` fonts.
