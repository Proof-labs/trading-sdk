#!/usr/bin/env bash
# Open a pull request with the queue discipline built in: the GitHub issue,
# why, and the end-of-work decision scan.
#
# Synced from Proof-labs/.github (templates/agent-config/.github/open-pr.sh).
# Interactive by default. Every queue-discipline answer can also be given as a
# flag, and when no terminal is available the decision answer MUST come from a
# flag, the script FAILS CLOSED instead of silently opening a ready PR with
# "No decision required".
#
# Usage:
#   bash .github/open-pr.sh [--base <branch>] [--title <text>]
#                           [--issue "<#N | Closes #N | Part of #N>" | --small-change]
#                           [--why <text>]
#                           [--no-decision
#                            | --decision "DEC-1 DEC-2"
#                            | --draft]
#
# A bare --issue reference becomes "Part of #N" (it never closes the issue
# unless you say so). On a GH<issue>/ branch the issue defaults to that number.
# --new-decision is disabled: new register rows stopped on 2026-12-03 (phase 1
# of retiring the register); a product decision goes in the Feature's spec, a
# workflow agreement in its workflows/ note in ProofOfBrain.
#
# Queue discipline (CLAUDE.md → Decision Routing & Review-Queue Discipline):
#   - pending decisions allow review but block merge until Decided;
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
  sed -n '2,34p' "$0" | sed 's/^# \{0,1\}//'
}

# ── args ──
base="dev"
title=""
issue=""
small_change=0
why=""
decrows=""
newdec=""
no_decision=0
draft_flag=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --base) base="${2:-}"; shift 2 ;;
    --base=*) base="${1#*=}"; shift ;;
    --title) title="${2:-}"; shift 2 ;;
    --issue|--task) issue="${2:-}"; shift 2 ;;
    --small-change) small_change=1; shift ;;
    --why) why="${2:-}"; shift 2 ;;
    --no-decision) no_decision=1; shift ;;
    --decision) decrows="${2:-}"; shift 2 ;;
    --new-decision) newdec="${2:-}"; shift 2 ;;
    --type|--priority) shift 2 ;;   # belonged to --new-decision; ignored
    --draft) draft_flag="--draft"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 1 ;;
  esac
done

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

# ── terminal detection: decision answers must never default silently ──
have_tty=0
if { : < /dev/tty; } 2>/dev/null; then
  have_tty=1
fi

retired_decision() {
  cat >&2 <<'EOF'
New decision-register rows stopped on 2026-12-03 (phase 1 of retiring the
register, Proof-labs/ProofOfBrain → workflows/feature-workflow-on-github-issues.md,
recommendation 11). Record the decision instead:
  - a product decision: in the Feature's spec, in its Decisions section,
    approved with the spec pull request;
  - a workflow agreement: in its workflows/ note in ProofOfBrain.
Cite only rows that already exist (--decision "DEC-1 DEC-2").
EOF
  exit 1
}
if [ -n "$newdec" ]; then
  retired_decision
fi

if [ "$have_tty" -eq 0 ] && [ "$no_decision" -eq 0 ] && [ -z "$decrows" ] \
   && [ -z "$draft_flag" ]; then
  cat >&2 <<'EOF'
Error: no terminal available and no decision answer given, refusing to open
a ready PR with an implicit "No decision required" (fail closed).

Non-interactive runs must state the decision scan's outcome explicitly:
  --no-decision                       the work needs no decision
  --decision "DEC-1 DEC-2"            cites existing register rows (review allowed; merge waits)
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

# ── decision scan ──
if [ "$no_decision" -eq 0 ] && [ -z "$decrows" ] \
   && [ -z "$draft_flag" ] && [ "$have_tty" -eq 1 ]; then
  echo
  echo "Does merging this PR require a product / economic / organisational decision?"
  echo "  (a new policy, parameters, ownership, release authority, see"
  echo "   Proof-labs/ProofOfBrain → delivery/decision-register.md)"
  echo "  • press Enter for no"
  echo "  • list existing register rows   e.g.  DEC-7 DEC-10"
  echo "  • a NEW decision gets no register row any more: it goes in the Feature's spec"
  ask "Decision" dec_answer
  if [ -z "$dec_answer" ]; then
    no_decision=1
  elif printf '%s' "$dec_answer" | grep -Eq '^DEC-[0-9]+([ ,]+DEC-[0-9]+)*$'; then
    decrows="$dec_answer"
  else
    retired_decision
  fi
fi

decision_line=""
if [ -n "$decrows" ]; then
  if ! printf '%s' "$decrows" | grep -Eq '^DEC-[0-9]+([ ,]+DEC-[0-9]+)*$'; then
    echo "Error: --decision expects register row ids like \"DEC-7 DEC-10\" (got: $decrows)." >&2
    exit 1
  fi
  decision_line="- [x] **Needs authority**, register rows: $decrows, **merge blocked** until they are Decided"
  echo "✓ Needs authority ($decrows), review is allowed; merge waits for decisions."
elif [ "$no_decision" -eq 1 ]; then
  decision_line="- [x] **No decision required**: routine work, reviewable on its merits"
  echo "✓ No decision required."
else
  # --draft with no declaration: park now, declare before marking ready.
  decision_line="- [ ] draft parked, run the decision scan and check a lane before marking ready"
  echo "✓ Parking as DRAFT, declare the decision scan before marking ready."
fi

body="$(printf '## Why\n\n%s\n\n## Issue\n\n%s\n\n## Decisions\n\n%s\n\n<!-- Opened via .github/open-pr.sh, edit to add a summary / test plan. -->\n' "$why" "$issue_line" "$decision_line")"

# Push first so `gh pr create` never falls into its own interactive push prompt.
echo "Pushing ${branch}…"
git push -u origin "$branch"

echo "Creating pull request…"
gh pr create --base "$base" --head "$branch" --title "$title" --body "$body" $draft_flag
