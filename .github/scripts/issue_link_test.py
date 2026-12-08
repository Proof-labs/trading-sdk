#!/usr/bin/env python3
"""Offline tests for issue_link.classify()."""

import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from issue_link import classify  # noqa: E402


def c(body="", title="docs: x", base="dev", head="docs/x", author="someone", same_repo=True):
    return classify(title, body, base, head, author, same_repo)


class ClassifyTests(unittest.TestCase):
    def test_closing_keywords_and_part_of_link(self):
        for body in ("Closes #12", "fixes: #3", "Resolved Proof-labs/exchange#40",
                     "Part of https://github.com/Proof-labs/ProofOfBrain/issues/1098",
                     "part of  #7"):
            self.assertEqual(c(body)[0], "linked", body)

    def test_issue_line_links(self):
        self.assertEqual(c("- **Issue:** #55")[0], "linked")

    def test_a_gh_branch_alone_does_not_link(self):
        self.assertEqual(c(head="GH98/fix/oracle")[0], "missing")
        self.assertEqual(c("Part of #98", head="GH98/fix/oracle")[0], "linked")

    def test_template_placeholder_and_bare_mentions_do_not_link(self):
        for body in ("- **Issue:** <!-- Closes #N  or  Part of #N -->",
                     "See #12 for context", "", None):
            self.assertEqual(c(body)[0], "missing", body)

    def test_small_change_box(self):
        self.assertEqual(c("- [x] **No issue, small change**: routine")[0], "small-change")
        self.assertEqual(c("- [ ] **No issue, small change**: routine")[0], "missing")

    def test_a_link_wins_over_the_small_change_box(self):
        self.assertEqual(c("Closes #1\n- [x] **No issue, small change**")[0], "linked")

    def test_exemptions(self):
        self.assertEqual(c(base="main", head="dev"), ("exempt", "promotion"))
        self.assertEqual(c(base="dev", head="main"), ("exempt", "back-merge"))
        self.assertEqual(c(title="Merge branch 'main' into dev"), ("exempt", "back-merge"))
        self.assertEqual(c(author="dependabot[bot]"), ("exempt", "dependency bump"))
        self.assertEqual(c(author="renovate"), ("exempt", "dependency bump"))
        self.assertEqual(c(title="chore(deps): bump vite"), ("exempt", "dependency bump"))
        self.assertEqual(c(title="Bump axios from 1 to 2"), ("exempt", "dependency bump"))
        self.assertEqual(c(title='Revert "feat: x"'), ("exempt", "revert"))

    def test_a_feature_branch_into_main_is_not_a_promotion(self):
        self.assertEqual(c(base="main", head="fix/x")[0], "missing")

    def test_a_written_back_merge_title_is_exempt(self):
        for title in ("chore: merge main back into dev", "Merge main into dev"):
            self.assertEqual(c(title=title, head="chore/sync"), ("exempt", "back-merge"), title)
        self.assertEqual(c(title="chore: merge main back into dev", base="main")[0], "missing")

    def test_titles_that_only_look_exempt_are_checked(self):
        for title in ("Merge branch 'mainnet-config'", "Bump version to 1.4.0",
                      "Revertible withdrawals", "Reverting the flaky test quarantine"):
            self.assertEqual(c(title=title)[0], "missing", title)

    def test_revert_titles(self):
        for title in ('Revert "feat: x"', "revert: drop the cache", "revert(api)!: undo"):
            self.assertEqual(c(title=title), ("exempt", "revert"), title)

    def test_a_forks_main_or_dev_is_not_a_promotion_or_back_merge(self):
        self.assertEqual(c(base="main", head="dev", same_repo=False)[0], "missing")
        self.assertEqual(c(base="dev", head="main", same_repo=False)[0], "missing")


if __name__ == "__main__":
    unittest.main()
