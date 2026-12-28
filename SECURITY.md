# Security

Schleuse is a gate, so a way around it is a security problem.

## Report it privately

Please use **[Report a vulnerability](https://github.com/Stefan-Paun/pr-airlock/security/advisories/new)** (you need a GitHub account) instead of a public issue for

- a shape of pull request that a [protected rule](docs/CONFIGURATION.md#threat-model) should block but does not;
- a way for a pull request to change its own result;
- a way to make Schleuse run, publish or leak something: code from the PR, a token, a command to the Actions runner, active Markdown in the comment.

What helps:

- the commit of Schleuse, and the command or workflow you used;
- what you expected, and what it said;
- a **harmless** example. Rebuild only the shape, with a placeholder like the cases in [`korpus/`](korpus/). Never attach working malware; a link to the pull request is enough.

This is a small project with one maintainer, so there is no promised response time.

## Versions

Fixes land on `main` and reach `@v1` with the next release. Older releases are not patched. The [changelog](CHANGELOG.md) lists closed gaps under *Unreleased* until then.

## Public issues are fine for

- false alarms, and gaps that are already written down as *not covered* in [docs/RULES.md](docs/RULES.md) or under [What it does not do](README.md#what-it-does-not-do);
- everything else that is not a way around the gate.

## You found a poisoned pull request or repository

Schleuse cannot take it down. [Report it to GitHub](https://docs.github.com/en/communities/maintaining-your-safety-on-github/reporting-abuse-or-spam). For PolinRider, the [OpenSourceMalware dossier](https://github.com/OpenSourceMalware/PolinRider) collects cases and explains what to check on an infected machine.
