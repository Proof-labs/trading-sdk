#!/usr/bin/env python3
"""Say whether a pull request links the GitHub issue it works on.

Every pull request names its issue (ProofOfBrain → workflows/feature-
workflow-on-github-issues.md): `Closes #N` or `Part of #N` in the body, or
the template's **Issue** line. A `GH<N>/` branch name alone is not a link:
it closes nothing, so the warning only suggests `Part of #N`. Routine work
may tick "No issue, small change" instead. Promotions (dev → main),
back-merges (main into dev), dependency bumps and reverts are exempt;
promotions and back-merges only between branches of the same repository,
so a fork's `main` or `dev` is not mistaken for one.

The check is advisory: it reports and never fails. The same `classify()`
feeds the weekly metric in Proof-labs/.github (scripts/issue_link_metric.py),
which counts the share of merged pull requests that link an issue.

Usage, in the issue-link workflow (reads the pull_request event):
  issue_link.py
"""

import json
import os
import re
import sys

# A reference to an issue: #N, owner/repo#N, or a full issue URL.
REF = (
    r"(?:https://github\.com/[\w.-]+/[\w.-]+/issues/\d+"
    r"|(?:[\w.-]+/[\w.-]+)?#\d+)"
)
# GitHub's closing keywords, plus "Part of" for work that leaves it open.
KEYWORD = re.compile(
    r"(?i)\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|part\s+of)\b:?\s+" + REF
)
ISSUE_LINE = re.compile(r"(?im)^\W*issue:[^\n]*?" + REF)
SMALL_CHANGE = re.compile(r"(?im)^\s*-\s*\[[xX]\]\s*\**\s*no issue,\s*small change")
BRANCH = re.compile(r"^GH(\d+)/")
COMMENT = re.compile(r"<!--.*?-->", re.S)

BOTS = {"dependabot", "dependabot[bot]", "renovate", "renovate[bot]"}
# Dependabot's own title ("Bump axios from 1 to 2"), a deps-scoped
# Conventional Commit, or Renovate's "Update dependency x".
DEPENDENCY_TITLE = re.compile(
    r"(?i)^(?:(?:build|chore|ci|fix)\(deps(?:-dev)?\)!?:"
    r"|bump\s+\S+\s+from\s+\S+\s+to\s|update dependency\s)"
)
# Git's merge message ("Merge branch 'main' into dev"), or a written title
# such as "chore: merge main back into dev". `main` must end the branch name,
# so "Merge branch 'mainnet-config'" is not one.
BACK_MERGE_TITLE = re.compile(
    r"(?i)^(?:merge (?:remote-tracking )?branch '?(?:origin/)?main'?(?=\s|$)"
    r"|(?:\w+(?:\([^)]*\))?!?:\s*)?merge\s+(?:origin/)?main\s+(?:back\s+)?into\s+dev\b)"
)
# GitHub's revert title ('Revert "feat: x"') or a revert Conventional Commit,
# not any title starting with the letters ("Revertible withdrawals").
REVERT_TITLE = re.compile(r'(?i)^revert(?:\s+"|(?:\([^)]*\))?!?:)')

LINKED, SMALL, MISSING = "linked", "small-change", "missing"


def classify(title, body, base, head, author, same_repo):
    """Return (outcome, reason).

    outcome: "exempt", "linked", "small-change" or "missing".
    reason: for an exempt pull request, why; otherwise "".
    same_repo: the head branch is in the base repository (not a fork).
    """
    title, body = title or "", body or ""
    if same_repo and base == "main" and head == "dev":
        return "exempt", "promotion"
    if base == "dev" and ((same_repo and head == "main") or BACK_MERGE_TITLE.match(title)):
        return "exempt", "back-merge"
    if (author or "").lower() in BOTS or DEPENDENCY_TITLE.match(title):
        return "exempt", "dependency bump"
    if REVERT_TITLE.match(title):
        return "exempt", "revert"
    text = COMMENT.sub("", body)
    if KEYWORD.search(text) or ISSUE_LINE.search(text):
        return LINKED, ""
    if SMALL_CHANGE.search(text):
        return SMALL, ""
    return MISSING, ""


def main():
    with open(os.environ["GITHUB_EVENT_PATH"]) as f:
        pr = json.load(f)["pull_request"]
    head_repo = (pr["head"].get("repo") or {}).get("full_name")
    outcome, reason = classify(
        pr.get("title"), pr.get("body"), pr["base"]["ref"], pr["head"]["ref"],
        (pr.get("user") or {}).get("login"),
        head_repo == pr["base"]["repo"]["full_name"],
    )
    branch = BRANCH.match(pr["head"]["ref"] or "")
    hint = f" The branch names #{branch.group(1)}: add `Part of #{branch.group(1)}`." if branch else ""
    messages = {
        "exempt": f"Exempt ({reason}): no issue needed.",
        LINKED: "Linked to an issue.",
        SMALL: "No issue, small change: counted as its own share.",
        MISSING: (
            "No issue linked. Add `Closes #N` or `Part of #N` to the body, or tick "
            "\"No issue, small change\" for routine work." + hint
            + " Advisory: this never blocks a merge."
        ),
    }
    level = "warning" if outcome == MISSING else "notice"
    print(f"::{level} title=Issue link::{messages[outcome]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
