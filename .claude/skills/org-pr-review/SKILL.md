---
name: org-pr-review
description: Self-check a pull request locally with the Proof reviewer agent before asking for human review. It checks the PR against the org review spec (Proof-labs/.github REVIEWING.md) and the repository's REVIEW.md, and gives the author feedback. Use before marking a PR ready for review, or when asked to pre-review a PR. Run it in a fresh session, not the one that wrote the change. It never changes the PR.
---

# org-pr-review

Runs the reviewer agent defined in the Proof PR review spec. The spec is the source of
truth. This skill only gathers the context and runs the spec's prompt. A personal skill
must not reuse the name `org-pr-review`.

## Rules

- The reviewer sets the bar and never meets it. Never change the pull request: no
  commits, pushes, file edits, approvals, review states, merges, labels or thread
  resolutions. Do not offer to fix findings; the author fixes them with a different
  agent.
- Run in a fresh session. If this session wrote or changed the PR, stop and say a
  separate session must run the review.
- Never relax a rule to reach `READY`. Record disagreements for the human reviewer.
- Report locally. Post the report as a PR comment, headed `AI review (REVIEWING.md vN)`,
  only when the person running the skill asks for that.

## Steps

The review runs in two stages. **Find** aims for coverage and produces a structured
list of findings. **Write** aims for clarity and turns that list into feedback the
author can act on. Context is built once and shared by every pass.

0. **Check the PR's state** (`gh pr view <n> --json state,isDraft,mergedAt`). If it
   is merged, say so in the first line and review in follow-up mode: there are no
   merge blockers, only fixes for the base branch and items to ticket. If it is
   closed, stop.
1. **Load the bar.** Fetch the spec from the org repository's `dev` branch:
   `gh api 'repos/Proof-labs/.github/contents/REVIEWING.md?ref=dev' -H "Accept: application/vnd.github.raw"`.
   For a PR in `Proof-labs/.github`, use `?ref=<base>` instead. If the fetch fails,
   stop and say so; never review without the bar. From the spec, take the version
   (the `**Version X.Y.**` line) and the fenced block under `### Prompt`: that text is
   the prompt every pass below runs under, verbatim. Run every pass with the line
   `Spec version: X.Y` placed before the prompt.
   Fetch this skill from the same ref
   (`gh api 'repos/Proof-labs/.github/contents/templates/agent-config/.claude/skills/org-pr-review/SKILL.md?ref=dev' -H "Accept: application/vnd.github.raw"`,
   with `?ref=<base>` for a PR in `Proof-labs/.github`) and compare it with this file.
   If they differ, stop with "local org-pr-review differs from <ref>; re-sync". The
   skill is part of the bar, so a review never runs from a stale or edited copy.

2. **Build the context pack once,** in `/tmp/review-<repo>-<n>-<headRefOid>/`, so a
   later round never reads an older head's pack. Every later pass reads from it and
   does not clone or search on its own.
   - **Mirrors:** keep one clone per repository in `~/.cache/proof-review/<repo>`. Clone
     it with `--filter=blob:none` the first time, and `git fetch` on later runs. Fetch
     the PR head (`git fetch origin pull/<n>/head`) and every commit the PR cites.
     Read code with `git show <commit>:<path>` and never check out over a working
     tree. If a fetch fails, stop and say so.
   - **`REVIEW.md`:** after the fetch, resolve the PR's base to a commit in the PR's own
     repository's mirror (`git -C ~/.cache/proof-review/<repo> rev-parse origin/<base>`)
     and read `REVIEW.md` from that commit, never from the head or from the checkout
     the session runs in. If the file is absent in that tree, continue with the spec
     alone and list "no REVIEW.md at <base>@<sha>" under What you could not check. If
     the rev-parse fails, stop.
   - **`pr.md`:** the title, body, linked issues and PRs, CI results, and earlier review
     rounds (`gh pr view <n> --json title,body,baseRefName,headRefOid,files,statusCheckRollup,reviews,comments`).
   - **`diff.patch`**, and the full text of every touched file at the head.
   - **`cited.md`:** every `file:line` the diff or the document cites, copied from the
     commit it names with a few lines either side. Add every cited `DEC-N` row with its
     status (`Proof-labs/ProofOfBrain` → `delivery/decision-register.md`), every cited
     issue or PR with its state and milestone, and, for code, the callers and callees
     of changed symbols and the upstream definitions of cross-repository types at the
     pinned revision.

3. **Find.** Every pass runs under the prompt from step 1, over the context pack,
   applying only the rules for the PR's kind (the spec's Review depth).
   - First, alone: kind, and motivation and shape (R1–R3). On a reshape, skip the
     other passes and go to step 5, as the prompt's step 1 says.
   - Then one narrow pass per area as separate parallel agents:
     - C1–C6;
     - claims against code (R7, and R5 for code);
     - decisions, the register and gaps (R9, R11);
     - downstream and duplication (R4, R8);
     - tests and security (R6, R10), for code only;
     - every `X` rule in `REVIEW.md`, and every rule in this kind's Review depth row
       that no pass above owns.

   Each pass writes findings, one per line, to `find-<area>.jsonl`, with these
   fields:
   - `part` of the proposal it concerns;
   - `rule`, `severity`;
   - `pr_says` (a quote with `file:line`);
   - `actually` (evidence at a commit);
   - `consequence`;
   - `resolved_when`.

   A pass that needs more context than the pack holds adds it to the pack, so the
   other passes can use it.

4. **Verify the high and medium findings.** Merge duplicates, keeping the highest
   severity and the strongest evidence. Then a separate pass tries to disprove each
   high and medium finding against the source and drops any it cannot support. Low
   findings and nits are not verified. Classify
   each kept finding as a blocker, a follow-up (it needs a tracker) or optional, and
   note whether the PR's decision or approach still stands.

5. **Write.** A separate pass, under the same prompt, turns the verified list into the
   report the prompt describes, headed `AI review (REVIEWING.md v<version>, base <sha>)`
   with the version from step 1 and the base commit from step 2. It lists any rule for
   the PR's kind that no pass ran under What you could not check. It reads only the
   verified list, the dropped list, `pr.md` and earlier review rounds, and it does not read the code again. It may merge, reorder
   and reword findings, but never adds one, and every high or medium finding appears
   above the fold or in the details, collapsed under
   `<details><summary>Evidence and replacement text</summary>` with the items dropped
   during verification and why.
