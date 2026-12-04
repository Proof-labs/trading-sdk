#!/usr/bin/env bash
# Proof-labs PreToolUse hook (matcher: Bash), the end-of-work spec check.
#
# Decisions are made and approved in the Feature's spec in Proof-labs/ProofOfBrain.
# By PR-creation time you know whether the code still does what the spec says.
# This hook intercepts `gh pr create` and refuses a READY pull request until the
# Spec section of the body has been answered. Detection and validation are
# STRUCTURAL:
#
#   - the command is tokenized (shlex) and split into segments on && ; |, a
#     segment is gated when it actually invokes gh's `pr create` subcommand
#     (global flags like `--repo X` between `gh` and `pr` are recognised), and
#     a segment is exempt only when it actually EXECUTES .github/open-pr.sh,
#     merely mentioning the helper (a comment, an echo) exempts nothing;
#   - a lane only counts when its checkbox is CHECKED (`- [x]`), a body
#     copied from the PR template with unchecked `- [ ]` lines is refused;
#   - "Follows spec" counts only as "Follows spec: yes";
#   - "Spec change" must cite the ProofOfBrain pull request that amends the
#     spec (Proof-labs/ProofOfBrain#N or its URL); the `#__` placeholder and
#     another repository's pull request don't count;
#   - malformed declarations fail closed.
#
# Explicit --draft skips the declaration gate until review is requested.
#
# Exit 2 = blocking: stderr is shown to the model and the tool call refused.

set -uo pipefail

if ! command -v jq >/dev/null 2>&1; then
  echo "PR-creation gate cannot run: jq is missing (fail closed). Install jq, or create the PR with --draft after installing." >&2
  exit 2
fi

payload="$(cat)"
if ! cmd="$(printf '%s' "$payload" | jq -r '.tool_input.command // empty' 2>/dev/null)"; then
  echo "PR-creation gate could not parse the hook payload (fail closed)." >&2
  exit 2
fi
[ -z "$cmd" ] && exit 0

# Cheap prefilter, anything that can possibly be a gh pr create goes to the
# structural check; everything else passes immediately.
case "$cmd" in
  *gh*create*) ;;
  *) exit 0 ;;
esac

if ! command -v python3 >/dev/null 2>&1; then
  echo "PR creation blocked: python3 is required by the spec check (or create the PR with --draft)." >&2
  exit 2
fi

CMD="$cmd" python3 - <<'PY'
import os, re, shlex, sys

cmd = os.environ.get("CMD", "")

HELP = """PR creation blocked: the Spec section hasn't been answered.

Decisions are made in the Feature's spec in Proof-labs/ProofOfBrain, not in the
pull request. Re-read the FULL branch diff, then put a CHECKED lane in the
body's `## Spec` section:

  - [x] **Follows spec: yes**
        (also for work with no spec: a Task, a Bug or a small change)
or
  - [x] **Spec change: #N**: Proof-labs/ProofOfBrain#N amends the spec
        (the code proved the spec wrong; that pull request gives the reason
        and the new evidence)

Interactive alternative: bash .github/open-pr.sh.
`--draft` always passes: draft is the parking state."""


def block(msg):
    print(msg, file=sys.stderr)
    sys.exit(2)


try:
    argv = shlex.split(cmd)
except ValueError:
    # Unparsable shell, we cannot know what it does. Fail closed.
    block("PR-creation gate could not tokenize this command (fail closed). "
          "Simplify the command, or create the PR with --draft.")

SEPARATORS = {"&&", "||", ";", "|", "&"}


def segments(tokens):
    seg = []
    for t in tokens:
        if t in SEPARATORS:
            if seg:
                yield seg
            seg = []
        else:
            seg.append(t)
    if seg:
        yield seg


ENV_ASSIGN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=")
GH_VALUE_FLAGS = {"-R", "--repo", "--hostname"}


def executable_index(seg):
    i = 0
    while i < len(seg) and ENV_ASSIGN.match(seg[i]):
        i += 1
    return i if i < len(seg) else None


def is_helper(seg):
    """True only when this segment EXECUTES open-pr.sh."""
    i = executable_index(seg)
    if i is None:
        return False
    head = os.path.basename(seg[i])
    if head.endswith("open-pr.sh"):
        return True
    if head in ("bash", "sh", "zsh"):
        for t in seg[i + 1:]:
            if t.startswith("-"):
                continue
            return os.path.basename(t).endswith("open-pr.sh")
    return False


def is_gh_pr_create(seg):
    """True when this segment invokes gh's `pr create`, global flags included."""
    i = executable_index(seg)
    if i is None or os.path.basename(seg[i]) != "gh":
        return False
    sub = []
    j = i + 1
    while j < len(seg) and len(sub) < 2:
        t = seg[j]
        if t in GH_VALUE_FLAGS:
            j += 2
            continue
        if t.startswith("-"):
            j += 1
            continue
        sub.append(t)
        j += 1
    return sub[:2] == ["pr", "create"]


gated = [s for s in segments(argv) if is_gh_pr_create(s) and not is_helper(s)]
if not gated:
    sys.exit(0)


def read_body(seg):
    body = None
    for i, a in enumerate(seg):
        if a in ("--body", "-b") and i + 1 < len(seg):
            body = seg[i + 1]
        elif a.startswith("--body="):
            body = a[len("--body="):]
        elif a in ("--body-file", "-F") and i + 1 < len(seg):
            try:
                body = open(seg[i + 1]).read()
            except OSError:
                block(f"PR creation blocked: --body-file {seg[i+1]} is unreadable (fail closed).\n\n{HELP}")
        elif a.startswith("--body-file="):
            try:
                body = open(a[len("--body-file="):]).read()
            except OSError:
                block(f"PR creation blocked: body file is unreadable (fail closed).\n\n{HELP}")
    return body


SPEC_REF = re.compile(r"\bProof-labs/ProofOfBrain(?:#|/pull/)\d+\b")


def validate(seg):
    if "--draft" in seg or "-d" in seg:
        return  # parking state, always allowed

    body = read_body(seg)
    if body is None:
        block(HELP)
    body = re.sub(r"<!--.*?-->", "", body, flags=re.S)
    lines = body.splitlines()

    def lane_checked(label):
        pat = re.compile(r"^\s*[-*]\s*\[[xX]\]\s*(\*\*)?" + re.escape(label))
        for idx, l in enumerate(lines):
            if pat.match(l):
                return idx
        return None

    follows = lane_checked("Follows spec: yes")
    change = lane_checked("Spec change")

    if follows is None and change is None:
        block(HELP)
    if follows is not None and change is not None:
        block("PR creation blocked: contradictory Spec lanes, 'Follows spec: yes' "
              "is checked together with 'Spec change'. Check the lane that is "
              "true and uncheck the other.")

    if change is not None:
        declaration = [re.sub(r"^.*?Spec change:\s*#N\**", "", lines[change])]
        for line in lines[change + 1:]:
            if re.match(r"^\s*(?:#|[-*]\s*\[)", line):
                break
            declaration.append(line)
        if not SPEC_REF.search("\n".join(declaration)):
            block("PR creation blocked: 'Spec change' is checked but cites no "
                  "ProofOfBrain pull request. Cite the pull request that amends "
                  "the spec, as Proof-labs/ProofOfBrain#N or "
                  "https://github.com/Proof-labs/ProofOfBrain/pull/N.")


for seg in gated:
    validate(seg)

sys.exit(0)
PY
rc=$?
[ "$rc" -eq 0 ] && exit 0
exit 2
