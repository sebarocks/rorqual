---
name: release-notes
description: Turn the git history since the last tag into release notes. Use when the user asks for release notes, a changelog or a summary of what changed between two versions.
license: MIT
compatibility: Needs git through run_command; the scripts/ helper is optional. Read-only.
metadata:
  author: rorqual
  version: "1"
allowed-tools: run_command read_file
---

# Release notes

Produce release notes from the repository's own history. Never invent a change that is not in a
commit.

## Steps

1. Find the base: `git describe --tags --abbrev=0`. If there is no tag, ask which commit to use as
   the base instead of guessing.
2. Read the commits: `git log --no-merges --pretty=format:'%h %s' <base>..HEAD`.
3. Group them by the kind of change — added, changed, fixed, removed — and drop the noise: version
   bumps, formatting-only commits and merge commits.
4. Write one line per user-visible change, in the present tense, with the commit hash in
   parentheses.
5. Put breaking changes first, under their own heading, and say what a user has to do.

## Rules

- A commit message that says nothing useful is not a change: leave it out.
- Do not describe internal refactors as features.
- If the range is empty, say so instead of writing a release with no content.
- Follow the shape in [references/format.md](references/format.md).

## Optional helper

`scripts/collect.sh` prints the commit list already filtered and numbered; run it only if the shell
allowlist includes `sh`. Otherwise use the `git log` command above.
