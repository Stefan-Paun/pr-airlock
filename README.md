# Schleuse (pr-airlock)

**A gate for incoming pull requests.** Schleuse reads a PR as *data* through the GitHub API, never checks it out and never runs it, and blocks the tricks that repository-poisoning campaigns like **PolinRider** use to smuggle code into popular projects.

## What it is about

Someone sends your project a pull request that looks like a small fix. It also touches a config file, and one line in there goes on hundreds of spaces further to the right, where nobody looks. Build tools load such files by themselves, so the hidden code runs on the computer of everyone who builds the project. In the PolinRider campaign it is a [backdoor that steals data](https://github.com/OpenSourceMalware/PolinRider) and copies itself into the victim's other projects.

![Drawing of a pull request. Visible in the diff: the line "export default config;" is removed and added again, both look the same. 507 spaces further to the right, the new line goes on with 4,784 characters of obfuscated code. Schleuse reports: BLOCK appended/padding, postcss.config.mjs line 12.](docs/hidden-code.svg)

*A drawing, not a screenshot. File, line and numbers are from a real attack, [prisma/prisma-examples#8391](https://github.com/prisma/prisma-examples/pull/8391); the hidden code itself is left out.*

What it has been measured on:

- **500 merged pull requests** of five large projects: 1 was blocked wrongly, 11 got a warning, 461 had no finding at all ([field test](#field-test-2026-12-27)).
- **Three documented attack PRs:** all blocked. They were known while the rules were built, so this is not a detection rate.
- A clean result means *none of the known shapes*, not *safe*.

The repository and the action are called `pr-airlock`; the command, the workflow file and the configuration are called `schleuse`, German for a canal lock. It is one tool.

## Try it

You need git and Node 20 or newer. There is nothing to install.

```sh
git clone https://github.com/Stefan-Paun/pr-airlock.git
cd pr-airlock
node bin/schleuse.mjs pr prisma/prisma-examples#8391   # the attack from the picture; only read, never run
node bin/schleuse.mjs scan ~/some-cloned-project       # "I cloned this, is it clean?" (no network)
node bin/schleuse.mjs selftest                         # every rule against the bundled test cases (no network)
```

The first command ends with exit code 1, because it finds something. Shortened output:

```text
Schleuse · prisma/prisma-examples#8391 · commit 57475fa · 15 files checked
  65 block · 1 warn · 0 info
  BLOCK appended/padding  accelerate/accelerate-hacker-news/postcss.config.mjs:12
        Code hidden behind 507 whitespace characters inside a line (fromCharCode, .split(, .join(). This is how PolinRider appends its loader to config files.
  Result: NOT passed. 65 findings at block in 13 files. Read them before anyone merges, checks out or runs this.
```

A clean run ends with exit code 0 and says:

```text
  Nothing suspicious. That does not mean safe, only: none of the shapes Schleuse knows.
```

`pr` works without a token for a few PRs per hour; for more, log in with `gh auth login` or set `GITHUB_TOKEN`. All commands, checking a branch before you merge it, exit codes and limits: [docs/COMMAND-LINE.md](docs/COMMAND-LINE.md).

## Use it as a workflow

> **Public repositories:** since 2 December 2026 GitHub [blocks `pull_request_target` by default](https://github.blog/changelog/2026-11-02-pull_request_target-blocked-by-default-december-2/) unless an Actions event policy allows it. Without that policy this workflow fails with an error and checks nothing. Private and internal repositories are not affected.

```yaml
# .github/workflows/schleuse.yml (full file: examples/schleuse.yml)
name: schleuse
on:
  pull_request_target:        # runs the workflow of your default branch; the PR is only read through the API
    types: [opened, synchronize, reopened, edited]   # edited: also when the target branch changes
permissions:
  contents: read
  pull-requests: write        # for comment: true; without the comment, change it to read
jobs:
  gate:
    runs-on: ubuntu-latest
    steps:
      - uses: Stefan-Paun/pr-airlock@v1   # newest 1.x release; a full commit SHA pins one exact state
        with:
          comment: true       # one sticky comment with the findings, updated on every push
```

Then allow the event for this one file ([GitHub's guide](https://docs.github.com/en/actions/how-tos/administer/control-workflow-execution)):

1. In the repository: **Settings → Actions → Policies**, create a policy.
2. Target only the workflow file `.github/workflows/schleuse.yml`. The event stays blocked for every other workflow.
3. Under the event rules, allow `pull_request_target`, and set the policy to active.
4. Open a test PR and look at the run.

Make the check required in branch protection. A PR cannot edit it away, because the workflow file comes from your default branch. Add no other steps to this workflow: it needs no checkout, and running PR code with this event is what leaks secrets.

There is a weaker way without a policy, [`examples/schleuse-pull-request.yml`](examples/schleuse-pull-request.yml): a fork can change that check in its own PR. **Neither way has been run live since the change of 2 December 2026**; the steps follow GitHub's documentation. The comparison, inputs, outputs and versions are in [docs/WORKFLOW.md](docs/WORKFLOW.md).

This page describes the `main` branch. What came after the last release is in the [changelog](CHANGELOG.md) under *Unreleased*; `@v1` does not have it yet.

## What it checks

It recognises attacks mainly by their *shape* and additionally by known markers. `block` fails the run, `warn` and `info` only appear in the report. Thresholds, special cases and what each rule does not see: [docs/RULES.md](docs/RULES.md).

| Rule | Level | Reports |
|---|---|---|
| [`appended/padding`](docs/RULES.md#appendedpadding) | block, warn | code that long whitespace pushes out of view |
| [`appended/huge-line`](docs/RULES.md#appendedhuge-line) | block, warn | one huge obfuscated line in a config or source file |
| [`appended/global-tag`](docs/RULES.md#appendedglobal-tag) | block, warn | the version tag that PolinRider loaders set, or their way back to `require` |
| [`marker/*`](docs/RULES.md#known-markers-marker) | block, warn | strings, addresses and file names known from published reports |
| [`disguise/magic-bytes`](docs/RULES.md#disguisemagic-bytes) | block, warn | a font or image that is really text or a script |
| [`disguise/data-after-end`](docs/RULES.md#disguisedata-after-end) | warn, info | text, code or other data appended to an image or font. Files of 256 KB or more are loaded a second time for this, at most 40 files and 20 MB per run |
| [`disguise/base64-block`](docs/RULES.md#disguisebase64-block) | warn | a large Base64 block in a source file |
| [`disguise/invisible`](docs/RULES.md#disguiseinvisible) | warn | 16 or more invisible characters in a row |
| [`disguise/chain-loader`](docs/RULES.md#disguisechain-loader) | warn | code that fetches its next stage from a blockchain transaction |
| [`autostart/vscode-task`](docs/RULES.md#autostartvscode-task) | block, warn | a VS Code task that runs when the folder is opened |
| [`autostart/vscode-settings`](docs/RULES.md#autostartvscode-settings), [`autostart/idea`](docs/RULES.md#autostartidea) | warn | settings that turn on automatic tasks; JetBrains startup configuration |
| [`autostart/agent-config`](docs/RULES.md#autostartagent-config) | warn | hooks, MCP servers and commands that an AI coding agent starts by itself |
| [`autostart/devcontainer`](docs/RULES.md#autostartdevcontainer) | warn | commands that a dev container runs by itself, above all `initializeCommand`, which runs on your own machine |
| [`autostart/code-workspace`](docs/RULES.md#autostartcode-workspace) | warn | a VS Code workspace file with a task that runs when it is opened |
| [`autostart/direnv`](docs/RULES.md#autostartdirenv) | warn | a new or changed `.envrc`, which direnv runs as a shell script |
| [`autostart/git-hooks`](docs/RULES.md#autostartgit-hooks) | warn | new or changed git hooks (`.husky/`, `.githooks/`, lefthook), a new source or command for pre-commit |
| [`autostart/build-wrapper`](docs/RULES.md#autostartbuild-wrapper) | warn | a Gradle or Maven wrapper that downloads from elsewhere, loses its checksum or gets another jar |
| [`autostart/native-build`](docs/RULES.md#autostartnative-build) | info | a new `binding.gyp` or `build.rs`, which npm or Cargo runs by itself |
| [`autostart/npm-lifecycle`](docs/RULES.md#autostartnpm-lifecycle) | block, warn | new or changed install scripts in `package.json` |
| [`autostart/pipe-to-shell`](docs/RULES.md#autostartpipe-to-shell) | warn, info | a download that goes straight into a shell |
| [`project/workflow-pwn-request`](docs/RULES.md#projectworkflow-pwn-request) | block, warn | a `pull_request_target` workflow that checks out the PR's code |
| [`project/workflow-from-fork`](docs/RULES.md#projectworkflow-from-fork) | warn | a workflow changed by a fork |
| [`project/gitignore-hide`](docs/RULES.md#projectgitignore-hide), [`project/new-script-in-root`](docs/RULES.md#projectnew-script-in-root) | warn | `.gitignore` entries that hide the campaign's scripts; a new script in the root folder |
| [`supply-chain/source-changed`](docs/RULES.md#supply-chainsource-changed) | block, warn | a package that suddenly comes from elsewhere, or has other content at the same version |
| [`supply-chain/registry-redirected`](docs/RULES.md#supply-chainregistry-redirected) | block, warn, info | an `.npmrc` or `.yarnrc*` that changes the registry or turns off TLS or checksums |
| [`supply-chain/direct-from-git-or-url`](docs/RULES.md#supply-chaindirect-from-git-or-url) | warn | a dependency from git, a URL or a path outside the repository |
| [`supply-chain/install-script`](docs/RULES.md#supply-chaininstall-script) | warn | a package that newly runs code on install |
| [`supply-chain/similar-name`](docs/RULES.md#supply-chainsimilar-name) | warn | a new package whose name looks like one you already use |
| [`supply-chain/lock-without-manifest`](docs/RULES.md#supply-chainlock-without-manifest) | info | a changed lockfile without a changed `package.json` |
| [`config/changed`, `config/invalid`](docs/RULES.md#configchanged-and-configinvalid) | block | a PR that changes `.schleuse.json`, or a broken configuration |
| [`check/incomplete`](docs/RULES.md#checkincomplete) | block, warn | something could not be checked |

## Configuration

A `.schleuse.json` in the root of your repository changes levels and thresholds and allows exceptions with a reason:

```json
{
  "version": 1,
  "rules": { "autostart/pipe-to-shell": "info" },
  "exceptions": [{ "path": "test/fixtures/**", "rule": "appended/huge-line", "reason": "synthetic test data" }],
  "failOn": "block"
}
```

It is read from the base branch, never from the PR under review, so a PR cannot loosen its own check. The rules with the highest severity cannot be turned off, and everything that is suppressed stays visible in the report. All fields, the threat model and the old German names: [docs/CONFIGURATION.md](docs/CONFIGURATION.md).

<a id="field-test-2026-11-01"></a>

## Field test (2026-12-27)

How often does Schleuse complain about ordinary pull requests? The 100 most recently opened merged PRs each of vercel/next.js, tailwindlabs/tailwindcss, shadcn-ui/ui, nestjs/nest and prisma/prisma, checked through the GitHub API, the way the action does it. Each PR counts once, under its highest level. First measured with the rules of version 1.1.0 and repeated on 28 December 2026 with the stricter rules of that day: the same findings for all 500 PRs.

| PRs | files | block | warn | info only | no finding |
|---:|---:|---:|---:|---:|---:|
| 500 | 9074 | 1 | 11 | 27 | 461 |

- **The 1 block is a false alarm.** nestjs/nest#18892 adds the project's own scanner against PolinRider, and that file contains one of the markers as a search pattern.
- **The 11 warnings:** in 9 PRs GitHub returned no diff for a large `pnpm-lock.yaml`, so Schleuse says *not checkable*. One is a workflow file changed from a fork, one a package name that resembles another one (a false alarm).
- **The 27 infos:** Dependabot or Renovate updated a lockfile without its `package.json`.

The findings were classified by an AI assistant (Claude) that read the diffs, not by a person. Every finding with its reason, the numbers per project and the command to repeat the test are in [docs/FIELD-TEST.md](docs/FIELD-TEST.md).

Limits: five JavaScript and TypeScript projects. Among the 9,074 changed files `disguise/magic-bytes` had only one to check, a `.woff2` (counted separately, not part of the stored results), so this says next to nothing about its false alarms. The three known attacks (prisma/prisma-examples#8391, neutralinojs/neutralinojs#1602, omar-dulaimi/prisma-zod-generator#363) were checked again on 2026-12-28; the padding thresholds were measured on such PRs, and new variants are untested.

## What it does not do

- It does not run, install or really understand the PR's code. A payload split across many short lines without padding would need a different detector.
- It does not read every file type. Code files are read even when GitHub leaves out their diff; other types without a diff (`.go`, `.css`, `Makefile`, `.exe`, …) only get a note in the report, which does not change the exit code. [Details](docs/RULES.md#checkincomplete).
- It does not know every file that starts something by itself; `script-shell` and `node-options` in an `.npmrc`, for example, have [no rule of their own yet](docs/RULES.md#autostart-autostart).
- It is not a replacement for scanning your own machine or organisation after an infection; see [wormward](https://github.com/0fatihyildiz/wormward) and the [OpenSourceMalware dossier](https://github.com/OpenSourceMalware/PolinRider) for that.

## Background

In 2026 a campaign that OpenSourceMalware attributes to North Korea infected thousands of repositories. It appends obfuscated JavaScript to config files such as `postcss.config.mjs` and `next.config.mjs`, behind 500 to 2,000 spaces, ships loaders disguised as `fa-solid-400.woff2`, and uses `.vscode/tasks.json` to run when a folder is opened. Maintainers of large projects (shadcn/ui, NestJS, Prisma, Apache Superset, neutralino) received pull requests with the payload inside otherwise plausible changes, and several of them wrote their own grep workflows. Schleuse is that workflow, packaged and without dependencies.

## Security and contributing

A way around the gate is a security problem: please [report it privately](SECURITY.md). False alarms and ideas go into an issue. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to change a rule, and has a list of the German words in the code.

## Development

```sh
node --test test/*.test.mjs
```

The shell has to expand `test/*.test.mjs` on Node 20. Newer versions (21 and up) also do it themselves, which matters on Windows.

Test fixtures are synthetic: they reproduce the *shape* of the payloads, never working code. The rules are in `lib/regeln/` (one file per family, pure functions over added lines and file bytes), the API client in `lib/github.mjs`, the local git mode in `lib/lokal.mjs` and `lib/git.mjs`, the configuration in `lib/konfig/`, the reports in `lib/bericht/`, the self-test in `lib/selbsttest/`, and the entry points in `bin/`. `scripts/feldtest.mjs` is the field test and not part of the action.

## Credits

Indicators and campaign analysis: [OpenSourceMalware](https://opensourcemalware.com) PolinRider dossier and follow-up issues. The API-only, no-checkout design follows the hand-written PR content guard the NestJS maintainers published. MIT.
