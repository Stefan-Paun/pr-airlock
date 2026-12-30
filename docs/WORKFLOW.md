# Schleuse as a GitHub workflow

The [README](../README.md#use-it-as-a-workflow) has the workflow file and the steps to set it up. This page explains the choices behind it.

## Two ways, and why A is the stronger one

| | A: `pull_request_target` and a policy | B: `pull_request` |
|---|---|---|
| Example | [`schleuse.yml`](../examples/schleuse.yml) | [`schleuse-pull-request.yml`](../examples/schleuse-pull-request.yml) |
| Setup in a public repository | workflow file and an event policy | workflow file only |
| Workflow file comes from | your default branch | the PR's merge commit, so **the PR can change or remove the check** |
| Comment on PRs from forks | yes, with `pull-requests: write` | no, the token is read-only; findings are in the job log and summary |
| PR with a merge conflict | runs | does not run |

The table and the steps follow GitHub's documentation ([securely using `pull_request_target`](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target), [events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request)). **Neither way has been run live since the change of 2 December 2026.**

### A: `pull_request_target`, allowed by a policy

Since 2 December 2026 GitHub [blocks `pull_request_target` by default in public repositories](https://github.blog/changelog/2026-11-02-pull_request_target-blocked-by-default-december-2/) unless an Actions event policy allows it. Without that policy the workflow fails with an error and checks nothing. Private and internal repositories are not affected.

GitHub blocks the event because workflows that check out and run PR code with it leak secrets. Schleuse does neither: no checkout step, no `npm install`, no `${{ }}` inside `run:`. Keep it that way and add no other steps to this workflow.

After setting up the [policy](https://docs.github.com/en/actions/how-tos/administer/control-workflow-execution), open a test PR and look at the run. **Policy insights**, next to the policies, lists blocked runs. An organisation or enterprise can add restrictions of its own.

### B: `pull_request`, without a policy

This way needs no policy and no write access. The rules and the configuration from the base branch are the same, but the gate is weaker: a fork can edit the workflow file in its own PR and turn the check into one that always passes. A required check does not prevent that. Schleuse reports a changed workflow from a fork (`project/workflow-from-fork`, warn) only if it still runs. Treat B as a help for reviewers, and read changes under `.github/` yourself.

## When a run starts

By default GitHub starts these events only when a PR is opened or reopened or gets new commits. The examples add `edited`, which [also fires when the target branch of the PR is changed](https://docs.github.com/en/webhooks/webhook-events-and-payloads?actionType=edited#pull_request). The configuration and the list of changed files depend on the target branch, and a required check [belongs to the latest commit](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/collaborating-on-repositories-with-code-quality-features/troubleshooting-required-status-checks), which stays the same. Without `edited`, a PR that passed against an old branch with a looser `.schleuse.json` would keep that result when it is pointed at your main branch.

`edited` also fires for a new title or description, so there are a few more runs. Do not skip them with an `if:`. GitHub reports a skipped job as "Success", so a new title could cover a failed check.

This follows from GitHub's documentation and from the code; it was not tried in a live run.

## Inputs and outputs

| Input | Default | Meaning |
|---|---|---|
| `fail-on` | `failOn` from `.schleuse.json`, else `block` | the run fails at this level or higher: `block`, `warn` or `info` |
| `comment` | `false` | keep one comment on the PR: posted at the first finding, updated on every run, set to "clean" once the findings are gone |
| `sarif` | none | write a SARIF file to this path, in a folder that exists; upload it with `github/codeql-action/upload-sarif` |
| `token` | the workflow's token | reading needs `contents: read` and `pull-requests: read`, the comment `pull-requests: write` |

Outputs: `level` (`block`, `warn`, `info` or `none`) and `findings` (their number).

## Which commit is judged

A run judges only the commit it was started for. GitHub's file list always shows the newest state of a PR, so Schleuse compares the head commit before and after reading the list. If a newer push is already there, the run fails with a message and judges nothing; the push has its own run. Re-running the job of an older commit fails for the same reason. If only the base commit changes meanwhile, the run starts again once, so that the configuration comes from the new base; if it changes again, the result is a `check/incomplete` at `block`. The report and the comment name the commit.

## Versions

The tag `v1` points to the newest 1.x release ([releases](https://github.com/Stefan-Paun/pr-airlock/releases)), so it moves. To pin one exact state, use the full commit SHA of a release instead of the tag. That is the safer choice for a workflow that may write comments; you then have to update it yourself.

The documentation in this repository describes the `main` branch. What came after the last release is in the [changelog](../CHANGELOG.md) under *Unreleased*.

Coming from v1.0.0 (1 November 2026): the output is English now and the rules have new ids ([table](CONFIGURATION.md#names-before-the-switch-to-english)). A code scanning setup that filters by rule id has to switch to them, and `--json` has English field names.
