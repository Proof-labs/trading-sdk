#!/usr/bin/env bash
# Proof-labs SessionStart hook.
#
# Reads the current git branch and injects context via SessionStart's
# `hookSpecificOutput.additionalContext` so Claude opens the session with
# the right framing. Hard enforcement (blocking Edit/Write on disallowed
# branches) lives in the sibling pre-tool-use.sh hook.

set -euo pipefail

# The checkout the session works in, when it belongs to the project's
# repository: a worktree is checked against its own branch, not the main
# checkout that CLAUDE_PROJECT_DIR names. A checkout of another repository the
# session has moved into is not ours, so the project directory is used.
common_dir() {
  (cd "$1" 2>/dev/null && cd "$(git rev-parse --git-common-dir 2>/dev/null)" 2>/dev/null && pwd -P)
}
same_repo() {
  local a b
  a=$(common_dir "$1") && b=$(common_dir "$2") && [ -n "$a" ] && [ "$a" -ef "$b" ]
}
project="${CLAUDE_PROJECT_DIR:-$(pwd)}"
cwd="$project"
top=$(git rev-parse --show-toplevel 2>/dev/null || true)
if [ -n "$top" ] && same_repo "$top" "$project"; then
  cwd="$top"
fi
branch=$(git -C "$cwd" branch --show-current 2>/dev/null || true)

# Strip an optional `GH<issue>/` prefix (a branch that closes a GitHub issue);
# the remainder is what the shapes below are matched against.
rest="$branch"
if [[ "$branch" =~ ^GH[0-9]+/ ]]; then
  rest="${branch#*/}"
fi

emit_context() {
  # Escapes input for embedding in a JSON string field.
  python3 -c '
import json, sys
print(json.dumps({
  "hookSpecificOutput": {
    "hookEventName": "SessionStart",
    "additionalContext": sys.stdin.read(),
  }
}))
' <<<"$1"
}

if [ -z "$branch" ] || [ "$branch" = "main" ] || [ "$branch" = "dev" ]; then
  emit_context "## Proof-labs branching policy (REQUIRED)

You are on \`${branch:-<no branch>}\`. Before making any code edits, you MUST:

1. Ask the user: **\"Which GitHub issue is this work for?\"** Work runs through an issue: a Task or Bug, or a \`Phase N:\` sub-issue under a Feature's tracker issue (\`Proof-labs/ProofOfBrain\` → \`workflows/feature-workflow-on-github-issues.md\`). If there is none, offer to open one; routine work such as a CI fix may go without.
2. Wait for the user's response, then read the issue (\`gh issue view <N> -R Proof-labs/<repo>\`).
3. Create a branch:
   - **With an issue (preferred):** \`git checkout -b GH<issue>/<type>/<slug>\` (e.g. \`GH98/fix/oracle-source-vectors\`), where \`<type>\` is one of: \`chore\`, \`feat\`, \`fix\`, \`docs\`, \`hotfix\`, \`infra\`, \`refactor\`.
   - **No issue, small change:** \`git checkout -b <type>/<slug>\`.
4. Confirm scope with the user before editing any files.

> The PreToolUse hook will reject Edit/Write tool calls until the current branch matches one of these patterns (writes to the plan file in plan mode are exempt). Do not try to bypass, fix the branch."
  exit 0
fi

issue=""
if [[ "$branch" =~ ^GH([0-9]+)/ ]]; then
  issue="${BASH_REMATCH[1]}"
fi

case "$rest" in
  W[0-9][0-9]-[0-9]*/*)
    ticket="${rest%%/*}"
    emit_context "## Proof-labs branching policy

Current branch: \`$branch\` (board card \`$ticket\`).

Board cards are retiring: work now runs through GitHub issues (\`Proof-labs/ProofOfBrain\` → \`workflows/feature-workflow-on-github-issues.md\`). This branch name is still accepted. When you open the PR, fill the **Issue** section with the GitHub issue for this work (\`Closes #N\` or \`Part of #N\`); ask the user which one if it isn't clear."
    ;;
  chore/*|feat/*|fix/*|docs/*|hotfix/*|infra/*|refactor/*|revert-*|dependabot/*|renovate/*)
    type="${rest%%/*}"
    if [ -n "$issue" ]; then
      emit_context "## Proof-labs branching policy

Current branch: \`$branch\` (type: \`$type\`, GitHub issue #$issue).

If you have not read issue #$issue this session, read it before editing (\`gh issue view $issue\`); for a Feature's sub-issue, also its tracker and the spec it links. When you open the PR, put \`Closes #$issue\` (or \`Part of #$issue\` if this PR is one step of it) in the **Issue** section."
    else
      emit_context "## Proof-labs branching policy

Current branch: \`$branch\` (type: \`$type\`, no GitHub issue in the name).

When you open the PR, fill the **Issue** section: \`Closes #N\` or \`Part of #N\` for the issue this work is for, or the stacked parent PR's issue. Tick **No issue, small change** only for routine work such as a CI fix or an ops task. The \`issue link\` check is advisory and never blocks a merge."
    fi
    ;;
  *)
    emit_context "## Proof-labs branching policy (ALERT)

Current branch: \`$branch\`, does **not** match the Proof-labs naming convention.

Allowed patterns:
- \`GH<issue>/<type>/<slug>\` for work on a GitHub issue (preferred, e.g. \`GH98/fix/oracle-source-vectors\`)
- \`<type>/<slug>\` for a small change with no issue, where type ∈ {chore, feat, fix, docs, hotfix, infra, refactor}
- \`W##-NN/<slug>\` (board card; still accepted while the boards retire)

The PreToolUse hook will reject Edit/Write calls (writes to the plan file in plan mode are exempt). Switch to a compliant branch (or rename this one) before editing."
    ;;
esac
