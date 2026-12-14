"""Exercise the real review workflow against an in-memory HubSpot transport."""
import copy
import json
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.error import HTTPError

import test_reusable
from app.hubspot import HubSpot, Rejected
from app.pipeline import manual_run, qualify_one
from app.workspace import Workspace

POLICY = json.loads((Path(__file__).resolve().parents[1] / "examples/product-profile.json").read_text())
MESSAGE = ("We sell B2B software. We want to pilot AI replies to customer support tickets next month. "
           "We use Zendesk with an approved knowledge base.")
DUE = "2099-12-16T15:00:00.000Z"
CONNECT = {"portal": "42", "token": "test-token-never-persist"}


def evidence():
    quotes = ["We sell B2B software.", "AI replies to customer support tickets", "We want to pilot",
              "next month", None, "We use Zendesk with an approved knowledge base."]
    return [dict(criterion_id=c["id"], status="met" if q else "unknown", reason=q or "Owner unspecified.",
                 citations=[{"source_id": "inquiry", "quote": q}] if q else [])
            for c, q in zip(POLICY["criteria"], quotes)]


class FakePortal:
    def __init__(self):
        self.account = {"accountType": "DEVELOPER_TEST", "portalId": 42}
        self.props = {"company": "[TEST] Meridian Cloud", "message": MESSAGE, "hubspot_owner_id": "7"}
        self.tasks = []
        self.writes = []
        self.calls = []
        self.timeout = self.paged = self.incomplete = False

    def __call__(self, token, method, path, body):
        self.calls.append(path)
        if token != CONNECT["token"]:
            raise AssertionError("Unexpected credential")
        if method == "GET" and path == "/account-info/v3/details":
            return self.account
        if method == "GET" and path == "/crm/v3/objects/contacts/100?properties=company,message,hubspot_owner_id":
            return {"id": "100", "properties": self.props.copy(), "archived": False}
        if method == "GET" and path == "/crm/v4/objects/contacts/100/associations/tasks?limit=100":
            links = {"results": [{"toObjectId": int(t["id"])} for t in self.tasks]}
            if self.paged:
                links["paging"] = {"next": {"after": "123"}}
            return links
        if method == "POST" and path == "/crm/v3/objects/tasks/batch/read":
            return {"status": "COMPLETE", "results": [] if self.incomplete else self.tasks}
        if method == "POST" and path == "/crm/v3/objects/tasks":
            self.writes.append(body)
            self.tasks.append({"id": "901", "archived": False, "properties": body["properties"].copy()})
            if self.timeout:
                raise ValueError("Lost response")
            return {"id": "901"}
        raise AssertionError((method, path))


class HubSpotTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.store = Workspace(Path(folder.name)/"test.db")
        self.store.save_profile(POLICY)
        self.api = FakePortal()
        self.connect()
        self.contact = {"portal": "42", "contact": "100"}

    def connect(self):
        self.hub = HubSpot(self.store, self.api)
        self.hub.handle("connect", CONNECT)

    def intake(self):
        peek = self.hub.handle("inspect", self.contact)
        return self.hub.handle("import", dict(self.contact, snapshot=peek["snapshot"]))

    def decision(self, route="Discovery"):
        lid = self.intake()["id"]
        run = manual_run(self.store, lid, evidence())
        self.assertEqual(run["result"]["route"], "Discovery")
        self.store.review(run["id"], route, "Reviewed against the intake message.")
        return dict(id=lid, portal="42", due=DUE)

    def prepare(self):
        data = self.decision()
        plan = self.hub.handle("preview", data)
        self.assertEqual(plan["status"], "ready")
        self.assertFalse(self.api.writes)
        return dict(data, proof=plan["proof"], confirm=True)

    def test_standard_and_wrong_portal_rejected(self):
        for k, v in [("accountType", "STANDARD"), ("portalId", 99)]:
            self.api.account[k] = v
            with self.assertRaises(ValueError):
                self.hub.handle("connect", CONNECT)
            self.api.account = FakePortal().account

    def test_preview_import_snapshot_and_replay(self):
        first = self.hub.handle("inspect", self.contact)
        self.assertFalse(self.store.leads())
        self.api.props["message"] += " More information."
        with self.assertRaises(ValueError):
            self.hub.handle("import", dict(self.contact, snapshot=first["snapshot"]))
        lid = self.intake()["id"]
        self.assertEqual(self.intake(), {"id": lid, "existing": True})
        self.assertEqual(len(self.store.leads()), 1)
        self.assertFalse(self.api.writes)

    def test_disconnected_or_incorrect_portal_cannot_read(self):
        with self.assertRaises(ValueError):
            self.hub.handle("inspect", dict(self.contact, portal="43"))
        self.hub.handle("disconnect", {})
        with self.assertRaises(ValueError):
            self.hub.handle("inspect", self.contact)
        self.assertEqual(len(self.api.calls), 1)

    def test_missing_message_and_owner(self):
        self.api.props["message"] = ""
        with self.assertRaisesRegex(ValueError, "Message"):
            self.intake()
        self.api.props.update(message=MESSAGE, hubspot_owner_id=None)
        with self.assertRaisesRegex(ValueError, "owner"):
            self.hub.handle("preview", self.decision())

    def test_csv_identity_cannot_grant_crm_write(self):
        from app.hubspot import contact_row
        row, _ = contact_row("42", "100", {"properties": self.api.props, "id": "100", "archived": False})
        lid = self.store.import_rows([row])["added"][0]
        with self.assertRaisesRegex(ValueError, "identity"):
            self.intake()
        with self.assertRaises(ValueError):
            self.hub.handle("preview", {"id": lid, "portal": "42", "due": DUE})

    def test_approval_and_route_gate(self):
        lid = self.intake()["id"]
        run = manual_run(self.store, lid, evidence())
        for route in (None, "Review needed", "Nurture", "Not a fit"):
            if route:
                self.store.review(run["id"], route, "Reviewed.")
            with self.assertRaisesRegex(ValueError, "Confirm"):
                self.hub.handle("preview", dict(id=lid, portal="42", due=DUE))
        self.assertFalse(self.api.writes)

    def test_provider_contract_to_task_preview(self):
        lid = self.intake()["id"]
        run = qualify_one(self.store, lid, self.store.setting("profile"), "stub", "stub",
                          analyzer=lambda *args: (evidence(), {}))
        self.store.review(run["id"], "Discovery", "")
        plan = self.hub.handle("preview", dict(portal="42", id=lid, due=DUE))
        self.assertEqual(plan["fields"]["hs_task_body"], "Who will own the rollout?")
        self.assertEqual(plan["fields"]["hubspot_owner_id"], "7")

    def test_create_verify_and_replay_after_restart(self):
        data = self.prepare()
        result = self.hub.handle("send", data)
        self.assertEqual(result["status"], "created")
        self.assertEqual(self.api.writes[0]["associations"], [{"to": {"id": "100"},
                         "types": [{"associationCategory": "HUBSPOT_DEFINED", "associationTypeId": 204}]}])
        self.assertEqual(result["fields"]["hs_task_subject"], "[SignalDesk] Discovery · [TEST] Meridian Cloud")
        self.connect()
        self.assertEqual(self.hub.handle("send", data)["status"], "existing")
        self.assertEqual(self.hub.link(data["id"])["task"], "901")
        self.assertEqual(len(self.api.writes), 1)
        self.assertNotIn(CONNECT["token"].encode(), Path(self.store.path).read_bytes())

    def test_no_replay_on_lost_response_or_missing_task(self):
        data = self.prepare()
        self.api.timeout = True
        with self.assertRaisesRegex(ValueError, "unverified"):
            self.hub.handle("send", data)
        self.connect()
        self.assertEqual(self.hub.handle("preview", data)["status"], "existing")
        self.api.tasks.clear()
        with self.assertRaisesRegex(ValueError, "prior"):
            self.hub.handle("send", data)
        self.assertEqual(len(self.api.writes), 1)

    def test_incomplete_task_reads_and_modified_tasks_block_create(self):
        data = self.prepare()
        self.api.paged = True
        with self.assertRaises(ValueError):
            self.hub.handle("send", data)
        self.api.paged = False
        self.api.tasks.append({"id": "20", "properties": {"hs_task_subject": "[SignalDesk] Other"}})
        for self.api.incomplete in (True, False):
            with self.assertRaises(ValueError):
                self.hub.handle("send", data)
        self.assertFalse(self.api.writes)

    def test_permission_failure_before_vs_after_submission(self):
        data = self.prepare()

        def reject_write(token, method, path, body):
            if path == "/crm/v3/objects/tasks":
                raise Rejected("403 write denied")
            return self.api(token, method, path, body)

        def reject_readback(token, method, path, body):
            if path.endswith("batch/read"):
                raise Rejected("403 read denied")
            return self.api(token, method, path, body)

        self.hub.transport = reject_write
        with self.assertRaisesRegex(ValueError, "write denied"):
            self.hub.handle("send", data)
        self.assertFalse(self.api.writes)
        self.hub.transport = reject_readback
        with self.assertRaisesRegex(ValueError, "rejected verification"):
            self.hub.handle("send", data)
        self.hub.transport = self.api
        self.assertEqual(self.hub.handle("preview", data)["status"], "existing")
        self.assertEqual(len(self.api.writes), 1)

    def test_sales_ready_preview_and_past_due(self):
        data = self.decision("Sales ready")
        with self.assertRaisesRegex(ValueError, "future"):
            self.hub.handle("preview", dict(data, due="2020-01-01T12:00:00Z"))
        plan = self.hub.handle("preview", data)
        self.assertIn("Schedule an evaluation", plan["fields"]["hs_task_body"])
        self.assertFalse(self.api.writes)

    def test_concurrent_clicks(self):
        data = self.prepare()
        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = list(pool.map(lambda _: self.hub.handle("send", data)["status"], range(2)))
        self.assertEqual(sorted(outcomes), ["created", "existing"])
        self.assertEqual(len(self.api.writes), 1)

    def test_changed_source_owner_or_policy_blocks_write(self):
        data = self.prepare()
        for k in ("company", "message", "hubspot_owner_id"):
            self.api.props[k] += "2"
            with self.assertRaises(ValueError):
                self.hub.handle("send", data)
            self.api.props[k] = self.api.props[k][:-1]
        profile = copy.deepcopy(POLICY)
        profile["thresholds"]["fit"] = 95
        self.store.save_profile(profile)
        with self.assertRaises(ValueError):
            self.hub.handle("send", data)
        self.assertFalse(self.api.writes)

    def test_stale_review_changed_due_and_missing_confirmation(self):
        data = self.prepare()
        for change in [dict(confirm=False), dict(proof="guessed"), dict(due=DUE.replace("2099","2098"))]:
            with self.assertRaises(ValueError):
                self.hub.handle("send", dict(data, **change))
        run = self.store.details(data["id"])["latest_run"]
        self.store.review(run["id"], "Sales ready", "Confirmed on call")
        with self.assertRaises(ValueError):
            self.hub.handle("send", data)
        self.assertFalse(self.api.writes)


class BridgeHTTPTests(unittest.TestCase):
    setUp = test_reusable.AppHTTPTests.setUp
    tearDown = test_reusable.AppHTTPTests.tearDown
    request = test_reusable.AppHTTPTests.request

    def test_connection_private_and_sample_offline(self):
        api = FakePortal()
        self.server.hubspot.transport = api
        with self.request("/api/hubspot/connect", CONNECT) as r:
            self.assertEqual(json.load(r), {"portal": "42"})
        with self.request("/api/state") as r:
            self.assertNotIn(CONNECT["token"].encode(), r.read())
        with self.request("/sample/api/state") as r:
            self.assertEqual(json.load(r)["hubspot"], {})
        for path in ("connect", "inspect", "import", "preview", "send", "disconnect"):
            with self.assertRaises(HTTPError) as error:
                self.request("/sample/api/hubspot/"+path, CONNECT)
            self.assertEqual(error.exception.code, 400)
        self.assertEqual(len(api.calls), 1)
