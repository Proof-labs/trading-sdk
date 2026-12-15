#!/usr/bin/env bash
# Open a pull request with the queue discipline built in: the GitHub issue,
# why, and the end-of-work spec check.
#
# Synced from Proof-labs/.github (templates/agent-config/.github/open-pr.sh).
# Interactive by default. Every queue-discipline answer can also be given as a
# flag, and when no terminal is available the spec answer MUST come from a
# flag, the script FAILS CLOSED instead of silently opening a ready PR with
# "Follows spec: yes".
#
# Usage:
#   bash .github/open-pr.sh [--base <branch>] [--title <text>]
#                           [--issue "<#N | Closes #N | Part of #N>" | --small-change]
#                           [--why <text>]
#                           [--follows-spec
#                            | --spec-change "<#N | URL>"
#                            | --draft]
#
# --base defaults to the repository's default branch.
# A bare --issue reference becomes "Part of #N" (it never closes the issue
# unless you say so). On a GH<issue>/ branch the issue defaults to that number.
# --spec-change names the ProofOfBrain pull request that amends the spec, when
# the code proved the spec wrong; a bare #N means Proof-labs/ProofOfBrain#N.
# Decisions are made in the Feature's spec, so this script asks no decision
# question and cites no register rows (--decision and --new-decision are retired).
#
# Queue discipline (AGENTS.md → Pull-request queue discipline):
#   - only an explicit --draft selects draft status.
#
# One-time convenience alias:
#   gh alias set prc '!bash .github/open-pr.sh'   # then just: gh prc
#
# Requires the GitHub CLI (`gh`), authenticated.

set -euo pipefail

if ! command -v gh >/dev/null 2>&1; then
  echo "Error: the GitHub CLI (gh) is required. See https://cli.github.com/" >&2
  exit 1
fi

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "Error: not inside a git repository." >&2
  exit 1
fi

usage() {
  awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"
}

# ── args ──
base=""
title=""
issue=""
small_change=0
why=""
spec_change=""
follows_spec=0
draft_flag=""
retired_flag=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --base) base="${2:-}"; shift 2 ;;
    --base=*) base="${1#*=}"; shift ;;
    --title) title="${2:-}"; shift 2 ;;
    --issue|--task) issue="${2:-}"; shift 2 ;;
    --small-change) small_change=1; shift ;;
    --why) why="${2:-}"; shift 2 ;;
    --follows-spec|--no-decision) follows_spec=1; shift ;;
    --spec-change) spec_change="${2:-}"; shift 2 ;;
    --decision|--new-decision) retired_flag="$1"; shift 2 ;;
    --type|--priority) shift 2 ;;   # belonged to --new-decision; ignored
    --draft) draft_flag="--draft"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 1 ;;
  esac
done

if [ -z "$base" ]; then
  if ! base="$(gh repo view --json defaultBranchRef --jq .defaultBranchRef.name)" || [ -z "$base" ]; then
    echo "Error: cannot read the repository's default branch; pass --base <branch>." >&2
    exit 1
  fi
fi

branch="$(git branch --show-current)"
if [ -z "$branch" ]; then
  echo "Error: detached HEAD, check out a branch before opening a PR." >&2
  exit 1
fi
case "$branch" in
  main|dev|develop|master)
    echo "You're on '$branch', switch to a feature branch before opening a PR." >&2
    exit 1
    ;;
esac

# Trim leading/trailing whitespace (spaces and tabs).
trim() {
  local s="$1"
  s="${s#"${s%%[![:space:]]*}"}"
  s="${s%"${s##*[![:space:]]}"}"
  printf '%s' "$s"
}

# ── terminal detection: spec answers must never default silently ──
have_tty=0
if { : < /dev/tty; } 2>/dev/null; then
  have_tty=1
fi

if [ -n "$retired_flag" ]; then
  cat >&2 <<EOF
$retired_flag is retired: decisions are made and approved in the Feature's spec
in Proof-labs/ProofOfBrain (its Decisions section), a workflow agreement in its
workflows/ note, and the decision register no longer gates a merge. Declare
the spec check instead:
  --follows-spec                      the change does what its spec says (or has no spec)
  --spec-change "#N"                  Proof-labs/ProofOfBrain#N amends the spec
EOF
  exit 1
fi

if [ "$have_tty" -eq 0 ] && [ "$follows_spec" -eq 0 ] && [ -z "$spec_change" ] \
   && [ -z "$draft_flag" ]; then
  cat >&2 <<'EOF'
Error: no terminal available and no spec answer given, refusing to open a
ready PR with an implicit "Follows spec: yes" (fail closed).

Non-interactive runs must state the spec check's outcome explicitly:
  --follows-spec                      the change does what its spec says (or has no spec)
  --spec-change "#N"                  Proof-labs/ProofOfBrain#N amends the spec
  --draft                             park as draft, declare later
EOF
  exit 1
fi

# Read one line from the terminal; abort (fail closed) if that's impossible.
ask() { # ask <prompt> <varname>
  local __prompt="$1" __var="$2" __ans=""
  printf "%s › " "$__prompt"
  if ! read -r __ans < /dev/tty; then
    echo "" >&2
    echo "Error: could not read from the terminal, aborting (fail closed). Use the flags in --help for non-interactive runs." >&2
    exit 1
  fi
  printf -v "$__var" '%s' "$(trim "$__ans")"
}

# Default the title to the latest commit subject.
default_title="$(git log -1 --pretty=%s 2>/dev/null || printf '%s' "$branch")"

echo "Opening a pull request:  $branch → $base"
echo

# ── issue ──
if [ -z "$issue" ] && [ "$small_change" -eq 0 ] && [[ "$branch" =~ ^GH([0-9]+)/ ]]; then
  issue="#${BASH_REMATCH[1]}"
  echo "✓ Issue from the branch name: $issue"
fi
if [ -z "$issue" ] && [ "$small_change" -eq 0 ] && [ "$have_tty" -eq 1 ]; then
  echo "Which GitHub issue is this work for?"
  echo "  • #N, or Proof-labs/<repo>#N for another repository (linked as Part of; close it by hand)"
  echo "  • a stacked PR reuses its parent PR's issue"
  echo "  • or press Enter for \"No issue, small change\" (routine work such as a CI fix)"
  ask "Issue" issue
  [ -z "$issue" ] && small_change=1
fi
if [ -z "$issue" ] && [ "$small_change" -eq 1 ]; then
  issue_line="- [x] **No issue, small change**"
  echo "✓ No issue, small change."
elif [ -z "$issue" ]; then
  # Non-interactive with no answer: leave it unlinked so the metric counts it as missing.
  issue_line="- **Issue:** <!-- Closes #N  or  Part of #N -->"
  echo "⚠ No issue linked: pass --issue or --small-change." >&2
else
  case "$issue" in
    [Cc]loses\ *|[Ff]ixes\ *|[Rr]esolves\ *|[Pp]art\ of\ *) ;;
    *)
      finish="n"
      # Another repository's issue is never closed on merge: always Part of.
      if [ "$have_tty" -eq 1 ] && [ "${issue#*/}" = "$issue" ]; then
        ask "Does this PR finish $issue (close it on merge)? [y/N]" finish
      fi
      if [ "$finish" = "y" ] || [ "$finish" = "Y" ]; then
        issue="Closes $issue"
      else
        issue="Part of $issue"
      fi
      ;;
  esac
  issue_line="- **Issue:** $issue"
  echo "✓ $issue"
fi

# ── why ──
if [ -z "$why" ] && [ "$have_tty" -eq 1 ]; then
  echo "Why are we building this?  (one line, the goal this serves; Enter to fill in later)"
  ask "Why" why
fi
[ -z "$why" ] && why="_fill in before review_"

# ── title ──
if [ -z "$title" ] && [ "$have_tty" -eq 1 ]; then
  ask "Title [$default_title]" title
fi
[ -z "$title" ] && title="$default_title"

# ── spec check ──
if [ "$follows_spec" -eq 0 ] && [ -z "$spec_change" ] \
   && [ -z "$draft_flag" ] && [ "$have_tty" -eq 1 ]; then
  echo
  echo "Does this change still do what its spec says?"
  echo "  • press Enter for yes (also for work with no spec: a Task, a Bug or a small change)"
  echo "  • or give the ProofOfBrain pull request that amends the spec   e.g.  #1140"
  ask "Spec change" spec_answer
  if [ -z "$spec_answer" ]; then
    follows_spec=1
  else
    spec_change="$spec_answer"
  fi
fi

spec_line=""
if [ -n "$spec_change" ]; then
  case "$spec_change" in
    https://github.com/Proof-labs/ProofOfBrain/pull/[0-9]*|Proof-labs/ProofOfBrain\#[0-9]*) ;;
    \#[0-9]*|[0-9]*) spec_change="Proof-labs/ProofOfBrain#${spec_change#\#}" ;;
    *)
      echo "Error: --spec-change expects the ProofOfBrain pull request that amends the spec, as #N, Proof-labs/ProofOfBrain#N or its URL (got: $spec_change)." >&2
      exit 1
      ;;
  esac
  spec_line="- [x] **Spec change: #N**: $spec_change amends the spec"
  echo "✓ Spec change: $spec_change"
elif [ "$follows_spec" -eq 1 ]; then
  spec_line="- [x] **Follows spec: yes**"
  echo "✓ Follows spec: yes."
else
  # --draft with no declaration: park now, declare before marking ready.
  spec_line="- [ ] draft parked, tick a Spec lane before marking ready"
  echo "✓ Parking as DRAFT, declare the spec check before marking ready."
fi

body="$(printf '## Why\n\n%s\n\n## Issue\n\n%s\n\n## Spec\n\n%s\n\n<!-- Opened via .github/open-pr.sh, edit to add a summary / test plan. -->\n' "$why" "$issue_line" "$spec_line")"

# Push first so `gh pr create` never falls into its own interactive push prompt.
echo "Pushing ${branch}…"
git push -u origin "$branch"

echo "Creating pull request…"
gh pr create --base "$base" --head "$branch" --title "$title" --body "$body" $draft_flag
