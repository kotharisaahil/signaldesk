"""Workflow checks for current decisions, policy changes and workspace isolation."""
import csv
import io
import json
import tempfile
import unittest
from pathlib import Path
from urllib.error import HTTPError

from app.decisions import preview
from app.provider import build_request
from app.sample import load_examples
from app.workspace import Workspace, brief, handoff_csv, parse_csv
import test_reusable


class DecisionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.store = Workspace(Path(self.temp.name) / "queue.db")
        load_examples(self.store)
        self.policy = self.store.setting("profile")
        self.rows = self.store.leads()

    def approved(self):
        return list(csv.DictReader(io.StringIO(handoff_csv(self.store.leads()))))

    def test_downloadable_inquiries_match_sample(self):
        path = Path(__file__).resolve().parents[1] / "examples" / "leads.csv"
        self.assertEqual([row["fingerprint"] for row in parse_csv(path.read_text())],
                         [row["fingerprint"] for row in self.rows])

    def test_manual_reference_routes(self):
        self.assertEqual([row["route"] for row in self.rows], [
            "Discovery", "Sales ready", "Sales ready", "Not a fit", "Review needed",
            "Nurture", "Sales ready", None])
        self.assertEqual([r["record_id"] for r in self.approved()], ["IN-1006", "IN-1007"])

    def test_review_includes_decision_owner_and_override_reason(self):
        first = self.rows[0]
        self.store.review(first["latest_run"]["id"], "Nurture", "Buyer deferred until Q3.")
        row = self.approved()[0]
        self.assertEqual(row["recommended_route"], "Discovery")
        self.assertEqual(row["current_route"], "Nurture")
        self.assertEqual(row["owner"], "Marketing")
        self.assertEqual(row["review_reason"], "Buyer deferred until Q3.")
        self.assertIn("revisit", row["next_step"])
        self.assertTrue(row["decision_id"] and row["reviewed_at"])

    def test_handoff_matches_review_and_brief(self):
        lead = self.rows[0]
        detail = self.store.review(lead["latest_run"]["id"], "Discovery", "Confirm the rollout owner.")
        row = self.approved()[0]
        self.assertEqual(row["next_step"], "Who will own the rollout?")
        self.assertEqual(detail["next_step"], row["next_step"])
        self.assertIn(row["next_step"], brief(detail))
        self.assertIn(row["review_reason"], brief(detail))
        self.assertIn(row["record_id"], brief(detail))

    def test_next_steps_do_not_chase_irrelevant_missing_details(self):
        self.assertIn("close", self.rows[3]["next_step"])
        self.assertIn("Schedule", self.rows[2]["next_step"])
        self.policy["thresholds"]["intent"] = 90
        version = self.store.save_profile(self.policy)["version"]
        self.store.rescore(self.rows[2]["latest_run"]["id"], version)
        result = self.store.leads(compact=True)
        self.assertIn("timeline", result[2]["next_step"])
        self.assertIn("Reassess", result[0]["next_step"])

    def test_unresolved_hold_never_appears_in_approved_export(self):
        self.store.review(self.rows[4]["latest_run"]["id"], "Review needed", "Need company type.")
        self.store.review(self.rows[6]["latest_run"]["id"], "Review needed", "Second opinion.")
        self.assertEqual([r["record_id"] for r in self.approved()], ["IN-1006"])

    def test_preview_uses_evidence_without_changing_decisions(self):
        before = self.approved()
        self.policy["thresholds"]["intent"] = 90
        outcome = preview(self.rows, self.policy)
        changes = [r for r in outcome["rows"] if r["before"] != r["after"]]
        self.assertEqual(len(changes), 1)
        self.assertEqual(changes[0]["company"], "Cobalt Works")
        self.assertEqual(changes[0]["after"], "Discovery")
        self.assertEqual(self.approved(), before)
        self.assertEqual(self.store.setting("profile")["thresholds"]["intent"], 60)

    def test_follow_up_copy_can_change_without_a_new_assessment(self):
        criterion = self.policy["criteria"][4]
        criterion["question"] = "Which team runs implementation?"
        version = self.store.save_profile(self.policy)["version"]
        self.store.rescore(self.rows[0]["latest_run"]["id"], version)
        self.assertEqual(self.store.leads()[0]["next_step"], criterion["question"])
        criterion["question"] = "x" * 301
        with self.assertRaises(ValueError):
            self.store.save_profile(self.policy)

    def test_changed_definition_requires_new_evidence(self):
        self.policy["criteria"][2]["description"] = "A signed order is available."
        self.assertTrue(all(r["after"] is None for r in preview(self.rows, self.policy)["rows"]))
        version = self.store.save_profile(self.policy)["version"]
        with self.assertRaisesRegex(ValueError, "fresh assessment"):
            self.store.rescore(self.rows[1]["latest_run"]["id"], version)

    def test_changed_product_blocks_rescoring(self):
        self.policy["customer"] = "Retail banks"
        version = self.store.save_profile(self.policy)["version"]
        with self.assertRaises(ValueError):
            self.store.rescore(self.rows[1]["latest_run"]["id"], version)

    def test_rescore_preserves_original_and_requires_fresh_review(self):
        self.policy["owners"]["Sales ready"] = "Enterprise sales"
        version = self.store.save_profile(self.policy)["version"]
        old = self.rows[6]["latest_run"]
        self.assertEqual(self.approved(), [])
        with self.assertRaisesRegex(ValueError, "older policy"):
            self.store.review(old["id"], "Sales ready", "")
        with self.assertRaises(ValueError):
            self.store.rescore(old["id"], "incorrect")
        new = self.store.rescore(old["id"], version)
        self.assertEqual(old["assessments"], new["assessments"])
        self.assertFalse(new["usage"])
        self.assertEqual(new["based_on"], old["id"])
        self.assertEqual(self.approved(), [])
        with self.assertRaisesRegex(ValueError, "newer assessment"):
            self.store.review(old["id"], "Sales ready", "")
        with self.assertRaises(ValueError):
            self.store.rescore(old["id"], version)
        self.store.review(new["id"], "Sales ready", "")
        self.assertEqual(self.approved()[0]["owner"], "Enterprise sales")
        detail = self.store.details(old["lead_id"])
        self.assertEqual(len(detail["runs"]), 2)
        self.assertEqual(detail["runs"][1]["profile"]["owners"]["Sales ready"], "Sales")

    def test_preview_duplicates_inside_file_and_in_database(self):
        rows = parse_csv("company,inquiry,record_id\nAcme,Call me,A\nAcme,Call me,B\nAcme,Call me,B")
        self.store.import_rows(rows[:1])
        batch = self.store.import_preview(rows)
        self.assertEqual([row["duplicate"] for row in batch], [True, False, True])
        self.assertEqual(self.store.import_rows(rows)["skipped"], 2)

    def test_internal_id_excluded_from_provider_input(self):
        lead = self.rows[0]
        payload = build_request(self.policy, lead, lead["latest_run"]["sources"], "model")
        self.assertNotIn(lead["record_id"], payload["input"])

    def test_queue_excludes_large_source_snapshots(self):
        row = self.store.leads(compact=True)[0]
        self.assertNotIn("sources", row["latest_run"])
        self.assertTrue(self.store.details(row["id"])["latest_run"]["sources"])


class SampleHTTPTests(unittest.TestCase):
    setUp = test_reusable.AppHTTPTests.setUp
    tearDown = test_reusable.AppHTTPTests.tearDown
    request = test_reusable.AppHTTPTests.request

    def test_sample_is_isolated_and_offline(self):
        with self.request("/sample/api/state") as response:
            sample = json.load(response)
        self.assertEqual(len(sample["leads"]), 8)
        self.assertTrue(sample["sample"])
        self.assertFalse(sample["connection"])
        for path in ("jobs", "research/x", "connection", "cancel/x", "leads", "import", "import-preview"):
            with self.assertRaises(HTTPError) as error:
                self.request("/sample/api/"+path, {})
            self.assertEqual(error.exception.code, 400)
        with self.request("/api/state") as response:
            live = json.load(response)
        self.assertFalse(live["leads"])
        self.assertFalse(live["profile"])
        with self.request("/sample/api/handoff.csv") as response:
            self.assertEqual(len(list(csv.DictReader(io.StringIO(response.read().decode())))), 2)

    def test_policy_change_and_rescore_over_http(self):
        with self.request("/sample/api/state") as response:
            state = json.load(response)
        proposal = state["profile"]
        proposal["thresholds"]["intent"] = 90
        lead = state["leads"][2]
        with self.request("/sample/api/impact", proposal) as response:
            self.assertEqual(json.load(response)["rows"][2]["after"], "Discovery")
        with self.request("/sample/api/profile", proposal) as response:
            version = json.load(response)["version"]
        with self.request("/sample/api/lead/"+lead["id"]) as response:
            self.assertTrue(json.load(response)["can_rescore"])
        with self.request("/sample/api/rescore/"+lead["latest_run"]["id"], {"profile_version":version}) as response:
            self.assertEqual(json.load(response)["result"]["route"], "Discovery")
