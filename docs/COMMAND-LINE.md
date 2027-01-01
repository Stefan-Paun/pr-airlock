# Schleuse on the command line

You need git and Node 20 or newer. There is nothing to install and there are no dependencies. Windows is not tested.

```sh
git clone https://github.com/Stefan-Paun/pr-airlock.git
```

On your own project, call it by the path of the clone. File names, `owner/repo#1` and `~/pr-airlock` are placeholders here:

```sh
cd ~/my-project
node ~/pr-airlock/bin/schleuse.mjs scan                       # every git-tracked file: "I cloned this, is it clean?"
node ~/pr-airlock/bin/schleuse.mjs diff main...some-branch    # a branch, before you merge or check it out
node ~/pr-airlock/bin/schleuse.mjs files postcss.config.mjs public/fonts/icons.woff2
node ~/pr-airlock/bin/schleuse.mjs prs owner/repo             # all open pull requests, as an overview
node ~/pr-airlock/bin/schleuse.mjs pr owner/repo#1 --md report.md --sarif report.sarif --fail-on warn
```

`--help` lists all commands and options. It writes `schleuse` for `node <clone>/bin/schleuse.mjs`.

**Exit codes:** 0 clean or below the threshold, 1 findings at or above `--fail-on`, 2 usage or API error. [`prs`](#prs-all-open-pull-requests-of-a-repository) also uses 2 when a pull request could not be checked.

**Reports:** `--json`, `--md` and `--sarif` write files, in addition to the output in the terminal. `prs` has no `--sarif`. The SARIF report carries a fingerprint per finding made of rule, file and excerpt, so GitHub code scanning recognises a finding again when its line moves.

## `pr`: a pull request on GitHub

**Token.** `pr` works without a token for public repositories, but GitHub then allows only [60 requests per hour](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) for your IP address. A PR takes at least four requests, plus one for each file that has to be read whole. For more than a few PRs set `GITHUB_TOKEN`, or log in once with `gh auth login`; Schleuse then uses that token. When the limit is used up and the reset is more than six minutes away, it stops with a message instead of waiting.

**Network.** A read from the API that fails on the way (connection error, no answer for 30 seconds, or status 500, 502, 503, 504) is repeated up to three times, after about 1, 3 and 9 seconds or the time GitHub asks for in `Retry-After` (at most two minutes). Per run there are at most ten repeats. Once such failures have cost five minutes, nothing is repeated any more and the limit per request drops to 5 seconds. Comments are never sent twice. If it still fails, the file counts as unchecked, or the run ends with exit code 2 and the reason. Behind a proxy: Node ignores `HTTPS_PROXY` unless you also set `NODE_USE_ENV_PROXY=1`, which needs [Node 22.21](https://nodejs.org/docs/latest-v22.x/api/cli.html#node_use_env_proxy1) or 24.

## `prs`: all open pull requests of a repository

```sh
node ~/pr-airlock/bin/schleuse.mjs prs owner/repo --limit 100 --md overview.md --json overview.json
```

Checks every open pull request the way `pr` does, up to three at a time, and prints an overview: level, number, commit, number of findings, title and rules. The worst come first, and within a level the newest. For the findings themselves call `pr` with the number. It only reads; nothing is written to GitHub.

- **Limit.** The 50 newest pull requests are checked, `--limit <n>` changes that (up to 3,000). The output always says how many older ones were left out (`beyondLimit` in the JSON). The list itself is read up to 3,000 pull requests; if there are more, the number is marked as *at least* (`openIsMinimum`).
- **Not checked is not clean.** If a pull request cannot be read (not found, network error, new push while reading), it is listed under *Not checked* with the reason, and the run goes on. When the rate limit is used up, the run stops, keeps its results and lists the remaining pull requests as not checked. If only some files of a pull request could not be read because of the network or that limit, it counts as checked only if the files that were read already reach the threshold; it is then marked *only partly read* (`partlyRead`). `pr` is different here: it reports such files as [`check/incomplete`](RULES.md#checkincomplete).
- **Exit codes.** 1 if at least one pull request reaches its threshold. 2 if none does, but at least one could not be checked. Otherwise 0. Pull requests beyond the limit do not change the exit code, because you chose the limit. A wrong call, or a list of pull requests that cannot be read, is also 2.
- **Configuration.** The `.schleuse.json` of each pull request's target commit applies, loaded once per commit. `--fail-on` overrides its `failOn` for all of them.
- **Requests.** One per 100 open pull requests (at least twice that if there are more than 100, because pull requests that close in between shift the pages), at least three per checked pull request, and one per target commit for the configuration. Without a token the 60 requests per hour are used up after fewer than 20 pull requests.
- **No SARIF.** `--sarif` is refused: the findings belong to different commits, and a SARIF report describes one.

## `files`: single files

`files` checks files as if they were completely new. It names each one by its path from the root of the repository you are in, so it does not matter from which subfolder you call it. Outside a git repository call it from the top folder of the project; a note reminds you.

## `diff` and `scan`: a local repository, without GitHub

Run these inside the repository you want to check, or name it (`--repo <path>` for `diff`, `scan <path>`).

```sh
node ~/pr-airlock/bin/schleuse.mjs diff                      # HEAD against the merge-base with origin/HEAD, main or master
node ~/pr-airlock/bin/schleuse.mjs diff main..other-branch   # two dots: direct comparison; main...other-branch: against the merge-base
node ~/pr-airlock/bin/schleuse.mjs diff other-branch         # one revision = the head; base = merge-base with the main branch (--base <rev> to choose)
node ~/pr-airlock/bin/schleuse.mjs scan [path]               # every git-tracked file of HEAD
```

[`examples/pre-merge.sh`](../examples/pre-merge.sh) shows a call before a merge.

**A `scan` of this repository itself reports dozens of findings and exits with 1. That is expected.** Schleuse contains the patterns it searches for: in the marker list (`lib/regeln/`), the inert test cases (`korpus/`, `test/`), and in documentation and examples that quote them. Any scanner that carries its search patterns as plain text has this problem; the one false block in the [field test](FIELD-TEST.md) is such a case.

The rules, reports and exit codes are the same as for `pr`. The files come from `git` instead of the API, in the same shape, so a given content yields the same findings either way. Renames and binary files behave as in the API path.

- **Nothing from the checked repository runs.** git is started as a child process with an argument list (never a shell), a cleaned environment (`GIT_CONFIG_NOSYSTEM`, no global config, no inherited `GIT_*`, no fetching of missing objects), and `-c` switches that turn off hooks, pager and `core.fsmonitor`; diffs use `--no-ext-diff --no-textconv`. Only read-only object commands (`diff`, `ls-tree`, `cat-file`, `rev-parse`, `merge-base`) are allowed; `status`, `checkout` and `add`, which would touch clean and smudge filters, are refused. Revisions are resolved to commit SHAs first and never passed on as options. Symlinks and submodules are never followed (reported as a note). `.gitattributes` and `.git/config` of the checked repository have no effect; tests with a prepared repository prove it.
- **Repositories of another user.** git refuses to read a repository that belongs to someone else (common in containers and on mounted drives), and the usual way out, `git config --global --add safe.directory …`, has no effect here. Run Schleuse as the owner of the folder or on a clone of your own; the error message says so.
- **Use a full clone.** `diff`, `files --base` and `config show --base` need the common ancestor. In a shallow clone (`--depth 1`, the default of `actions/checkout`) run `git fetch --unshallow` first. In a partial clone (`--filter=…`) objects can be missing, and Schleuse does not download them: `git fetch --refetch --no-filter` gets them. Without them the command stops with exit code 2.
- **Configuration works as with `pr`.** `diff` and `scan` apply the `.schleuse.json` of the merge-base (for `scan`: of HEAD against the main branch; on the main branch itself that is HEAD), never the one of the checked head. If the head changes, adds or deletes `.schleuse.json` (a symlink counts too), that is a `config/changed` finding and the change has no effect. Without a findable main branch `scan` uses the defaults and says so. `diff` without an argument on the main branch itself (nothing to compare) prints a clear note instead of a silent "0 files".
- **`diff`** reads one patch per file (up to 1 MB each, 50 MB in total); code without a patch is read whole (up to 5 MB). What stays unchecked is reported as in the API path: a [`check/incomplete`](RULES.md#checkincomplete) finding or, for file types that no rule reads whole, a note. At most 3,000 files.
- **`scan`** reads the committed state of `HEAD` from the object database, not the working tree: uncommitted edits and ignored files are not part of it. It skips `node_modules`, symlinks and submodules (all noted), checks up to 20,000 files, and always covers the whole repository. Rules that only make sense for a change (`project/workflow-from-fork`, `project/new-script-in-root` and every `supply-chain/*` rule except `registry-redirected`) are off in a scan and listed as *not applicable* in the output (`meta.notApplicable` in the JSON).
- A leading dash in a file name or revision is safe; use `--` before a positional argument that starts with `-`.

## `selftest`: hit rate and false alarms per rule

```sh
node bin/schleuse.mjs selftest                        # table per rule, exit 1 on an unmarked miss or false alarm
node bin/schleuse.mjs selftest --rule 'appended/*'    # one rule or family
node bin/schleuse.mjs selftest --format md --date 2026-12-28 > docs/METRICS.md
```

Every rule runs against a bundled corpus in [`korpus/`](../korpus/): one folder per case with a `fall.json` (id, `boese` = bad or `gut` = good, expected rules, reason; names and reasons are in German) and the diff as a fixture (`kopf` adds the whole file after the change, for rules that read more than the diff; `inhalt` is the content of a new or only renamed file).

*Bad* cases reproduce only the **shape** of known attacks (padding, appended block, auto-run entry). The payload is an inert placeholder such as `console.log('platzhalter')`, and a hygiene check in `npm test` rejects execution calls, addresses outside reserved example domains, and Base64 or escape runs that decode to text. *Good* cases are harmless changes that are easy to confuse: minified files, build configs, long data lines, editor tasks, translations, lockfile updates.

Rates always come with their counts. Known limits of a rule are marked in the case (`bekannt`, with the severity for a false alarm) and listed, not hidden; they count in the rates but do not fail the run. If one disappears or a known false alarm changes severity, the self-test fails until the corpus is updated. The current numbers are in [METRICS.md](METRICS.md); `npm test` checks that the file matches the corpus. They say the rules catch the shapes they were built for, not that unknown attacks are caught.
