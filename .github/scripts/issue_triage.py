#!/usr/bin/env python3
"""Check that an issue carries the values its type needs, and say what is missing.

Whoever opens an issue sets its values (ProofOfBrain → workflows/issue-
severity-and-priority.md and workflows/feature-workflow-on-github-issues.md):

- every issue: a Type (`Task`, `Bug` or `Feature`);
- a Bug: Severity, Likelihood, Priority (= Severity × Likelihood from the
  grid), Environment, a milestone, and a Sub-type of `Bug` or `Incident`; an
  Incident also carries an Incident severity (P1 to P4);
- a Task: a Priority, set directly, and a Sub-type of `Enhancement`,
  `Refactor`, `Test`, `Chore`, `Infrastructure`, `Performance` or `Process Improvement`;
- a Feature: a Priority, set directly; no Sub-type.

The Sub-type field was named Kind until it was renamed live; either name is read.

Severity, Likelihood and Environment are bug fields, so a Task or Feature is
never asked for them. A milestone is optional outside Bugs. The parent issue
is never required: an issue that belongs to no feature has none.

This script reads an issue through the GitHub API and:

- when something is missing or inconsistent, adds the `needs-triage` label
  and posts (or updates) one comment that lists exactly what to set;
- when everything is set, removes the label and updates that comment to
  say so.

Usage (GH_TOKEN and GH_REPO in the environment, as in the workflow):
  issue_triage.py <issue-number>   check one issue
  issue_triage.py --sweep          re-check every open `needs-triage` issue

It never reads the issue title or body, so nothing an issue author writes
reaches a command line.
"""

import json
import os
import subprocess
import sys

LABEL = "needs-triage"
MARKER = "<!-- issue-triage -->"
RULES = (
    "https://github.com/Proof-labs/ProofOfBrain/blob/HEAD/workflows/"
    "issue-severity-and-priority.md"
)
BUG_FIELDS = ("Severity", "Likelihood", "Priority", "Environment")
# An Incident's Priority is read from its Incident severity.
INCIDENT_PRIORITY = {"P1": "Urgent", "P2": "High", "P3": "Medium", "P4": "Low"}

SUB_TYPES = {
    "Task": ("Enhancement", "Refactor", "Test", "Chore", "Infrastructure", "Performance",
             "Process Improvement"),
    "Bug": ("Bug", "Incident"),
}

# Priority = Severity × Likelihood (the grid in the rules note).
PRIORITY = {
    ("Critical", "High"): "Urgent",
    ("Critical", "Medium"): "Urgent",
    ("Critical", "Low"): "High",
    ("High", "High"): "High",
    ("High", "Medium"): "High",
    ("High", "Low"): "Medium",
    ("Medium", "High"): "Medium",
    ("Medium", "Medium"): "Medium",
    ("Medium", "Low"): "Low",
    ("Low", "High"): "Low",
    ("Low", "Medium"): "Low",
    ("Low", "Low"): "Low",
}


def problems(issue_type, fields, milestone):
    """What is missing or inconsistent, as sentences; empty when complete.

    issue_type: "Bug" | "Feature" | "Task" | None
    fields: field name → selected option name, for the fields that are set
    milestone: milestone title or None
    """
    found = []
    field_name = "Sub-type"
    if "Sub-type" not in fields and "Kind" in fields:
        field_name = "Kind"
    sub_type = fields.get(field_name)
    if issue_type is None:
        found.append("**Type**: `Bug`, `Feature` or `Task`.")
        return found
    if issue_type == "Bug":
        # An Incident's P1-P4 Incident severity replaces Severity and Likelihood.
        incident = sub_type == "Incident"
        required = (("Incident severity", "Priority", "Environment") if incident
                    else BUG_FIELDS)
        for name in required:
            if not fields.get(name):
                found.append(f"**{name}** (issue field).")
        severity, likelihood = fields.get("Severity"), fields.get("Likelihood")
        priority = fields.get("Priority")
        if incident:
            level = fields.get("Incident severity")
            expected = INCIDENT_PRIORITY.get(level)
            if expected and priority and priority != expected:
                found.append(
                    f"**Priority** is {priority}, but Incident severity {level} "
                    f"gives **{expected}**."
                )
        else:
            expected = PRIORITY.get((severity, likelihood))
            if expected and priority and priority != expected:
                found.append(
                    f"**Priority** is {priority}, but Severity {severity} × "
                    f"Likelihood {likelihood} gives **{expected}**."
                )
        if milestone is None:
            found.append(
                "**Milestone**: the launch phase it must be fixed by "
                "(`Private Alpha`, …)."
            )
    elif not fields.get("Priority"):
        found.append(f"**Priority** (issue field), set directly for a {issue_type}.")
    allowed = SUB_TYPES.get(issue_type)
    if allowed and not sub_type:
        found.append(
            f"**Sub-type** (formerly **Kind**): choose an available value for a {issue_type}."
        )
    elif sub_type and not allowed:
        found.append(
            f"**{field_name}** is `{sub_type}`, but a {issue_type} has no {field_name}: clear it."
        )
    elif sub_type and sub_type not in allowed:
        found.append(
            f"**{field_name}** is `{sub_type}`, which is not a {issue_type} {field_name}: "
            f"choose an available value for a {issue_type}."
        )
    return found


def comment_body(found):
    if not found:
        return (
            f"{MARKER}\nTriage complete: every value this issue type needs is set. "
            f"([Rules]({RULES}))"
        )
    lines = "\n".join(f"- {p}" for p in found)
    return (
        f"{MARKER}\nThis issue is missing values that whoever opens an issue "
        f"sets:\n\n{lines}\n\nFor a Bug, also state the reason for the "
        "Severity and Likelihood in one sentence in the issue body. Set the "
        "parent `Feature` issue when it belongs to one. The "
        f"`{LABEL}` label comes off by itself once the values are set "
        f"(checked daily). [Rules]({RULES})"
    )


def gh(*args, stdin=None):
    out = subprocess.run(
        ["gh", *args], input=stdin, capture_output=True, text=True, check=True
    )
    return out.stdout


QUERY = """
query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      state
      issueType { name }
      milestone { title }
      labels(first: 50) { nodes { name } }
      issueFieldValues(first: 20) {
        nodes {
          ... on IssueFieldSingleSelectValue {
            name
            field { ... on IssueFieldSingleSelect { name } }
          }
        }
      }
    }
  }
}
"""


def read_issue(repo, number):
    owner, name = repo.split("/", 1)
    data = json.loads(
        gh(
            "api", "graphql",
            "-f", f"query={QUERY}",
            "-f", f"owner={owner}",
            "-f", f"name={name}",
            "-F", f"number={number}",
        )
    )
    issue = data["data"]["repository"]["issue"]
    fields = {
        node["field"]["name"]: node["name"]
        for node in issue["issueFieldValues"]["nodes"]
        if node and node.get("field")
    }
    return {
        "state": issue["state"],
        "type": (issue["issueType"] or {}).get("name"),
        "milestone": (issue["milestone"] or {}).get("title"),
        "labels": {n["name"] for n in issue["labels"]["nodes"]},
        "fields": fields,
    }


def upsert_comment(repo, number, body):
    comments = json.loads(
        gh("api", "--paginate", "--slurp",
           f"repos/{repo}/issues/{number}/comments")
    )
    mine = [c for page in comments for c in page
            if c.get("body", "").startswith(MARKER)]
    payload = json.dumps({"body": body})
    if mine:
        if mine[0]["body"] != body:
            gh("api", "-X", "PATCH",
               f"repos/{repo}/issues/comments/{mine[0]['id']}",
               "--input", "-", stdin=payload)
    else:
        gh("api", "-X", "POST", f"repos/{repo}/issues/{number}/comments",
           "--input", "-", stdin=payload)
    return bool(mine)


def check(repo, number):
    issue = read_issue(repo, number)
    if issue["state"] != "OPEN":
        return
    found = problems(issue["type"], issue["fields"], issue["milestone"])
    if found:
        gh("label", "create", LABEL, "--repo", repo, "--force",
           "--color", "D93F0B",
           "--description", "Missing values its issue type needs (type, fields, milestone)")
        if LABEL not in issue["labels"]:
            gh("issue", "edit", str(number), "--repo", repo,
               "--add-label", LABEL)
        upsert_comment(repo, number, comment_body(found))
        print(f"#{number}: {len(found)} value(s) missing")
    elif LABEL in issue["labels"]:
        gh("issue", "edit", str(number), "--repo", repo,
           "--remove-label", LABEL)
        upsert_comment(repo, number, comment_body([]))
        print(f"#{number}: complete, label removed")
    else:
        print(f"#{number}: complete")


def main(argv):
    repo = os.environ["GH_REPO"]
    if argv == ["--sweep"]:
        numbers = json.loads(
            gh("issue", "list", "--repo", repo, "--state", "open",
               "--label", LABEL, "--limit", "500", "--json", "number")
        )
        for item in numbers:
            check(repo, item["number"])
        return 0
    if len(argv) == 1 and argv[0].isdigit():
        check(repo, int(argv[0]))
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
