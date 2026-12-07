#!/usr/bin/env python3
"""Offline tests for issue_triage.py's rules; no network, no gh."""

import importlib.util
from pathlib import Path
import sys
import unittest

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location(
    "issue_triage", Path(__file__).with_name("issue_triage.py"))
triage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(triage)

BUG = {"Severity": "Low", "Likelihood": "Medium", "Priority": "Low",
       "Environment": "DevNet", "Sub-type": "Bug"}


class ProblemsTests(unittest.TestCase):
    def test_a_complete_bug_has_no_problems(self):
        self.assertEqual(triage.problems("Bug", BUG, "Private Alpha"), [])

    def test_a_bare_issue_asks_for_the_type_first(self):
        found = triage.problems(None, {}, None)
        self.assertEqual(len(found), 1)
        self.assertIn("**Type**", found[0])

    def test_a_bare_bug_lists_every_bug_value(self):
        text = "\n".join(triage.problems("Bug", {}, None))
        for name in ("Severity", "Likelihood", "Priority", "Environment",
                     "Milestone", "Sub-type"):
            self.assertIn(f"**{name}**", text)

    def test_a_task_needs_only_priority_and_sub_type(self):
        self.assertEqual(triage.problems(
            "Task", {"Priority": "High", "Sub-type": "Chore"}, None), [])
        text = "\n".join(triage.problems("Task", {}, None))
        self.assertIn("**Priority**", text)
        self.assertIn("**Sub-type**", text)
        for name in ("Severity", "Likelihood", "Environment", "Milestone"):
            self.assertNotIn(name, text)

    def test_a_feature_needs_only_a_priority(self):
        self.assertEqual(triage.problems("Feature", {"Priority": "Medium"}, None), [])
        [found] = triage.problems("Feature", {}, None)
        self.assertIn("**Priority**", found)

    def test_a_sub_type_must_fit_the_type(self):
        [found] = triage.problems("Task", {"Priority": "Low", "Sub-type": "Incident"}, None)
        self.assertIn("not a Task Sub-type", found)
        [found] = triage.problems("Feature", {"Priority": "Low", "Sub-type": "Chore"}, None)
        self.assertIn("has no Sub-type", found)

    def test_enhancement_is_a_task_sub_type_only(self):
        self.assertEqual(triage.problems(
            "Task", {"Priority": "Low", "Sub-type": "Enhancement"}, None), [])
        [found] = triage.problems("Bug", {**BUG, "Sub-type": "Enhancement"}, "Private Alpha")
        self.assertIn("not a Bug Sub-type", found)

    def test_the_old_field_name_kind_is_still_read(self):
        self.assertEqual(triage.problems(
            "Task", {"Priority": "High", "Kind": "Chore"}, None), [])
        fields = {"Kind": "Incident", "Incident severity": "P1",
                  "Priority": "Urgent", "Environment": "DevNet"}
        self.assertEqual(triage.problems("Bug", fields, "Private Alpha"), [])

    def test_unset_sub_type_guidance_lists_both_field_names(self):
        [found] = triage.problems("Task", {"Priority": "High"}, None)
        self.assertIn("**Sub-type** (formerly **Kind**)", found)
        self.assertNotIn("Enhancement", found)

    def test_invalid_legacy_value_names_the_field_to_edit(self):
        [found] = triage.problems("Task", {"Priority": "High", "Kind": "Incident"}, None)
        self.assertIn("**Kind** is `Incident`", found)
        self.assertNotIn("Sub-type", found)

    def test_an_incident_needs_its_severity(self):
        fields = {**BUG, "Sub-type": "Incident"}
        [found] = triage.problems("Bug", fields, "Private Alpha")
        self.assertIn("**Incident severity**", found)
        fields["Incident severity"] = "P4"
        self.assertEqual(triage.problems("Bug", fields, "Private Alpha"), [])

    def test_an_incident_needs_no_severity_or_likelihood(self):
        fields = {"Sub-type": "Incident", "Incident severity": "P1",
                  "Priority": "Urgent", "Environment": "DevNet"}
        self.assertEqual(triage.problems("Bug", fields, "Private Alpha"), [])

    def test_an_incident_priority_is_read_from_its_severity(self):
        fields = {"Sub-type": "Incident", "Incident severity": "P3",
                  "Priority": "Urgent", "Environment": "DevNet"}
        [found] = triage.problems("Bug", fields, "Private Alpha")
        self.assertIn("Incident severity P3 gives **Medium**", found)
        fields["Priority"] = "Medium"
        self.assertEqual(triage.problems("Bug", fields, "Private Alpha"), [])

    def test_a_priority_off_the_grid_is_named(self):
        fields = {**BUG, "Severity": "Critical", "Likelihood": "Low",
                  "Priority": "Medium"}
        [found] = triage.problems("Bug", fields, "Private Alpha")
        self.assertIn("gives **High**", found)

    def test_the_grid_covers_every_pair(self):
        levels = ("Critical", "High", "Medium", "Low")
        for severity in levels:
            for likelihood in ("High", "Medium", "Low"):
                self.assertIn((severity, likelihood), triage.PRIORITY)
        self.assertEqual(triage.PRIORITY[("Critical", "Medium")], "Urgent")
        self.assertEqual(triage.PRIORITY[("Low", "High")], "Low")

    def test_the_comment_carries_the_marker_either_way(self):
        self.assertTrue(triage.comment_body([]).startswith(triage.MARKER))
        body = triage.comment_body(["**Type**: x."])
        self.assertTrue(body.startswith(triage.MARKER))
        self.assertIn("- **Type**: x.", body)


if __name__ == "__main__":
    unittest.main(verbosity=2)
