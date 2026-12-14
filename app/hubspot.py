"""One reviewed inquiry -> one follow-up in a pinned HubSpot developer test portal."""
import hashlib
import html
import http.client
import json
import re
import threading
from datetime import datetime, timezone

from .workspace import ident, validate_input
from .research import timestamp


def numeric(value):
    if not re.fullmatch(r"[1-9][0-9]{0,19}", str(value)):
        raise ValueError("Use a positive numeric HubSpot ID.")
    return str(value)


def digest(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()


class Rejected(ValueError):
    """The service explicitly rejected a request before accepting the task."""


def request(token, method, path, body=None):
    """Fixed HTTPS destination. No redirects, secret logging or POST retries."""
    conn = http.client.HTTPSConnection("api.hubapi.com", timeout=12)
    try:
        conn.request(method, path, None if body is None else json.dumps(body).encode(),
                     {"Authorization": "Bearer " + token, "Content-Type": "application/json"})
        response = conn.getresponse()
        if response.status in (400, 401, 403, 404, 422, 429):
            raise Rejected("HubSpot HTTP {}. Check permissions, fields and limits before retrying.".format(response.status))
        if not 200 <= response.status < 300:
            raise ValueError("HubSpot HTTP {}. Check the record and app permissions.".format(response.status))
        raw = response.read(1_000_001)
        if len(raw) > 1_000_000:
            raise ValueError("HubSpot response too large. Check the record in HubSpot.")
        data = json.loads(raw)
        if not isinstance(data, dict):
            raise ValueError("Invalid HubSpot response.")
        return data
    except (OSError, http.client.HTTPException, UnicodeError, json.JSONDecodeError):
        raise ValueError("HubSpot did not return a usable response.") from None
    finally:
        conn.close()


def account(info, expected):
    if info.get("accountType") != "DEVELOPER_TEST" or numeric(info.get("portalId")) != expected:
        raise ValueError("Use a developer test account token matching the entered Hub ID.")


def contact_row(portal, contact_id, record):
    if numeric(record.get("id")) != contact_id or record.get("archived") is not False:
        raise ValueError("HubSpot returned an archived or different contact.")
    props = record["properties"]
    if not (props.get("message") or "").strip():
        raise ValueError("This contact has no Message. Add an inquiry in HubSpot first.")
    if not (props.get("company") or "").strip():
        raise ValueError("Set the contact's Company Name in HubSpot first.")
    fields = {"company": props["company"].strip(), "inquiry": props["message"].strip()}
    # A changed message is a new assessment, even when only capitalization changed.
    fields["record_id"] = "hs:{}:{}:{}".format(portal, contact_id, digest(fields)[:24])
    owner = props.get("hubspot_owner_id")
    return validate_input(fields), numeric(owner) if owner else None


def task_fields(lead, owner, due):
    if lead["stage"] != "Approved" or lead["route"] not in ("Sales ready", "Discovery"):
        raise ValueError("Confirm a current Sales ready or Discovery decision before sending.")
    if not owner:
        raise ValueError("Assign a contact owner in HubSpot before creating a task.")
    if not isinstance(due, str) or not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z", due):
        raise ValueError("Select a due date and time.")
    when = datetime.fromisoformat(due[:-1] + "+00:00")
    return {"hs_task_subject": "[SignalDesk] {} · {}".format(lead["route"], lead["company"]),
            "hs_task_body": lead["next_step"], "hs_timestamp": str(int(when.timestamp() * 1000)),
            "hs_task_type": "TODO", "hs_task_status": "NOT_STARTED", "hubspot_owner_id": numeric(owner)}


def task_payload(contact_id, fields):
    return {"properties": dict(fields, hs_task_body=html.escape(fields["hs_task_body"])),
            "associations": [{"to": {"id": numeric(contact_id)},
                              "types": [{"associationCategory": "HUBSPOT_DEFINED", "associationTypeId": 204}]}]}


def verify_task(record, fields):
    props = record["properties"]
    body = html.unescape(re.sub(r"<[^>]+>", "", props.get("hs_task_body") or "")).strip()
    due = str(props.get("hs_timestamp", ""))
    if not due.isdigit():
        dt = datetime.fromisoformat(due.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            raise ValueError("No timezone on HubSpot task.")
        due = str(int(dt.timestamp() * 1000))
    observed = dict(props, hs_task_body=body, hs_timestamp=due)
    if record.get("archived") is not False or any(observed.get(k) != v for k, v in fields.items()):
        raise ValueError("The existing task differs from this preview. Inspect it in HubSpot.")


class HubSpot:
    def __init__(self, store, transport=request):
        self.store, self.transport = store, transport
        self.lock = threading.Lock()
        self.portal = self.token = None

    def link(self, lid):
        link = self.store.setting("hubspot:"+lid)
        if link:
            receipt = self.store.setting("handoff:{portal}:{contact}".format(**link))
            if receipt:
                link.update(due=receipt["due"], task=receipt.get("id"))
        return link

    def call(self, path, body=None):
        return self.transport(self.token, "GET" if body is None else "POST", path, body)

    def status(self):
        return {"portal": self.portal}

    def handle(self, action, data):
        with self.lock:
            if action == "disconnect":
                self.token = self.portal = None
                return self.status()
            if action == "connect":
                portal, token = numeric(data.get("portal")), data.get("token")
                if not isinstance(token, str) or not re.fullmatch(r"[!-~]{1,1000}", token):
                    raise ValueError("Enter the private app token without spaces.")
                account(self.transport(token, "GET", "/account-info/v3/details", None), portal)
                self.token, self.portal = token, portal
                return self.status()
            if not self.portal or data.get("portal") != self.portal:
                raise ValueError("Reconnect the correct HubSpot test account in Settings.")
            if action in ("inspect", "import"):
                return self.intake(data, action == "import")
            if action in ("preview", "send"):
                return self.handoff(data, action == "send")
            raise ValueError("Unknown HubSpot operation.")

    def contact(self, cid):
        obj = self.call("/crm/v3/objects/contacts/" + cid + "?properties=company,message,hubspot_owner_id")
        return contact_row(self.portal, cid, obj)

    def intake(self, data, save):
        cid = numeric(data.get("contact"))
        row, owner = self.contact(cid)
        preview = {"company": row["company"], "inquiry": row["inquiry"], "owner": owner,
                   "snapshot": digest([row, owner])}
        if not save:
            return preview
        if data.get("snapshot") != preview["snapshot"]:
            raise ValueError("This inquiry changed. Preview it again.")
        # Only a verified import gets a link. CSV-supplied record IDs grant no CRM access.
        with self.store.db() as db:
            db.execute("BEGIN IMMEDIATE")
            existing = db.execute("SELECT id FROM contacts WHERE fingerprint=?", (row["fingerprint"],)).fetchone()
            if existing:
                lid = existing["id"]
                if not db.execute("SELECT 1 FROM settings WHERE key=?", ("hubspot:"+lid,)).fetchone():
                    raise ValueError("A local record already uses this identity. No link created.")
            else:
                lid = ident()
                row.update(id=lid, created_at=timestamp())
                db.execute("INSERT INTO contacts VALUES (?,?,?,?)",
                           (lid, row["fingerprint"], json.dumps(row), row["created_at"]))
                db.execute("INSERT INTO settings VALUES (?,?)",
                           ("hubspot:"+lid, json.dumps({"portal": self.portal, "contact": cid})))
        return {"id": lid, "existing": bool(existing)}

    def linked_tasks(self, cid):
        links = self.call("/crm/v4/objects/contacts/" + cid + "/associations/tasks?limit=100")
        rows = links.get("results")
        if not isinstance(rows, list) or links.get("paging", {}).get("next") or len(rows) > 100:
            raise ValueError("Cannot check all task associations. Inspect this contact in HubSpot.")
        ids = {numeric(x.get("toObjectId")) for x in rows}
        if not ids:
            return []
        tasks = self.call("/crm/v3/objects/tasks/batch/read",
                          {"properties": ["hs_task_subject","hs_task_body","hs_task_type","hs_task_status",
                                          "hs_timestamp","hubspot_owner_id"],
                           "inputs": [{"id": i} for i in sorted(ids)]})
        records = tasks.get("results", [])
        if (tasks.get("status") != "COMPLETE" or tasks.get("errors") or
                {numeric(t.get("id")) for t in records} != ids):
            raise ValueError("Task check incomplete. No new task will be submitted.")
        return [t for t in records if (t["properties"].get("hs_task_subject") or "").startswith("[SignalDesk] ")]

    def handoff(self, data, send):
        lid = data.get("id")
        if not isinstance(lid, str):
            raise ValueError("Choose a linked contact.")
        link = self.store.setting("hubspot:"+lid)
        if not link or link["portal"] != self.portal:
            raise ValueError("Import this contact from the connected account first.")
        cid = numeric(link["contact"])
        account(self.call("/account-info/v3/details"), self.portal)
        row, owner = self.contact(cid)
        lead = self.store.details(lid)
        if row["fingerprint"] != lead["fingerprint"]:
            raise ValueError("The contact changed. Import and review the new inquiry.")
        fields = task_fields(lead, owner, data.get("due"))
        proof = digest([link, lid, lead["review"], fields])
        plan = dict(contact=cid, portal=self.portal, fields=fields, proof=proof)
        if send and (data.get("proof") != proof or data.get("confirm") is not True):
            raise ValueError("Review the latest task preview and confirm it.")
        # One task per contact in this pilot. Block changes instead of overwriting a rep's work.
        key = "handoff:{}:{}".format(self.portal, cid)
        receipt = self.store.setting(key)
        matches = self.linked_tasks(cid)
        if matches:
            if len(matches) != 1:
                raise ValueError("Multiple SignalDesk tasks exist. Reconcile them in HubSpot.")
            task = matches[0]
            tid = numeric(task["id"])
            if receipt and (receipt.get("id", tid) != tid or receipt["proof"] != proof):
                raise ValueError("A previous handoff exists. Inspect task " + tid + " in HubSpot.")
            verify_task(task, fields)
            if send or receipt:
                self.store.set_setting(key, {"proof": proof, "id": tid, "due": data["due"]})
            return dict(plan, status="existing", task=tid)
        if receipt:
            raise ValueError("A prior request is recorded. Check HubSpot before any further action.")
        if int(fields["hs_timestamp"]) <= datetime.now(timezone.utc).timestamp()*1000:
            raise ValueError("Choose a future due date.")
        if not send:
            return dict(plan, status="ready")
        # Reserve durably before POST. Interrupted or ambiguous requests cannot be replayed blindly.
        with self.store.db() as db:
            db.execute("BEGIN IMMEDIATE")
            run, policy = self.store.current_run(db, lead["latest_run"]["id"])
            current = db.execute("SELECT MAX(id) FROM decisions WHERE run_id=?", (run["id"],)).fetchone()[0]
            if current != lead["review"]["id"] or policy["version"] != run["profile"]["version"]:
                raise ValueError("The decision changed. Refresh before sending.")
            reservation = json.dumps({"proof": proof, "due": data["due"]})
            if not db.execute("INSERT OR IGNORE INTO settings VALUES (?,?)", (key, reservation)).rowcount:
                raise ValueError("A prior request is recorded. Inspect HubSpot first.")
        try:
            try:
                created = self.call("/crm/v3/objects/tasks", task_payload(cid, fields))
            except Rejected:
                # Only an explicit refusal of this POST releases the reservation.
                # Failed verification reads must never trigger a second POST.
                with self.store.db() as db:
                    db.execute("DELETE FROM settings WHERE key=? AND body=?", (key, reservation))
                raise
            tid = numeric(created["id"])
            self.store.set_setting(key, {"proof": proof, "id": tid, "due": data["due"]})
            tasks = self.linked_tasks(cid)
            if len(tasks) != 1 or numeric(tasks[0]["id"]) != tid:
                raise ValueError("Task association not verified.")
            verify_task(tasks[0], fields)
        except Rejected:
            if not self.store.setting(key):
                raise
            raise ValueError("Task sent. HubSpot rejected verification. Inspect the contact before proceeding.") from None
        except (KeyError, ValueError, TypeError, AttributeError):
            raise ValueError("Task submission unverified. Check HubSpot and repeat the same preview. No automatic retry.") from None
        return dict(plan, status="created", task=tid)
