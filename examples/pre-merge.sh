#!/bin/sh
# Example: check someone else's branch BEFORE you check it out, build it or merge it.
# No network, no token. schleuse only reads git objects and runs nothing from the repository.
# This is not installed anywhere; copy what you need.
set -eu

BRANCH="${1:?usage: pre-merge.sh <branch>}"
SCHLEUSE="${SCHLEUSE:-node /path/to/pr-airlock/bin/schleuse.mjs}"

# The branch name comes from outside: pass it after "--" and in quotes.
# $SCHLEUSE is unquoted on purpose (it contains "node <path>").
# shellcheck disable=SC2086
$SCHLEUSE diff --fail-on warn --md schleuse-report.md -- "main...$BRANCH"
echo "schleuse: nothing at warn or higher. Now check out or merge: git merge --no-ff -- \"$BRANCH\""
