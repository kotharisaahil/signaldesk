"""Policy comparison and dispatch rules. All functions are side-effect free."""
from .engine import score, validate_profile


def same_evidence_rules(old, new):
    def definitions(p):
        criteria = {c["id"]: (c["group"], c["label"], c["description"]) for c in p["criteria"]}
        return p["name"], p["description"], p["customer"], criteria

    return definitions(old) == definitions(new)


def stage(lead):
    if not lead["latest_run"]:
        return "Unassessed"
    if lead["stale"]:
        return "Outdated"
    if not lead["review"] or lead["route"] == "Review needed":
        return "In review"
    return "Approved"


def preview(leads, proposed):
    """Do not reuse evidence when a question or product has changed."""
    new = validate_profile(proposed)
    rows = []
    for lead in leads:
        run = lead.get("latest_run")
        if not run:
            continue
        old = run["profile"]
        before = run["result"]["route"]
        after = None
        if same_evidence_rules(old, new):
            after = score(new, run["assessments"])["route"]
        rows.append({"company": lead["company"], "before": before, "after": after,
                     "previous_owner": old["owners"][before], "owner": new["owners"][after] if after else None,
                     "reviewed": bool(lead["review"]), "same_version": old["version"] == new["version"]})
    return {"rows": rows, "version": new["version"]}


def next_step(lead):
    """Use the current route and prioritize the evidence that blocks it."""
    run, route = lead["latest_run"], lead["route"]
    if not run:
        return "Assess the inquiry against the current policy."
    if lead["stale"]:
        return "Reassess under the current policy before handoff."
    if route == "Not a fit":
        return "Record the mismatch and close this inquiry."
    if route == "Nurture":
        return "Check when the buyer expects to revisit the evaluation."
    if route == "Sales ready":
        return "Schedule an evaluation and agree on success criteria."
    if route != run["result"]["route"]:
        return ("Review the decision note before routing." if route == "Review needed"
                else "Discuss the reviewer's open questions with the buyer.")
    group = run["result"].get("blocking_group")
    statuses = {a["criterion_id"]: a["status"] for a in run["assessments"]}
    criteria = sorted(run["profile"]["criteria"], key=lambda c: (not c["required"], -c["weight"]))
    for c in criteria:
        if statuses[c["id"]] == "conflict":
            return "Resolve conflicting evidence for {}.".format(c["label"])
    for c in criteria:
        if group and c["group"] != group:
            continue
        if statuses[c["id"]] == "unknown" or (c["required"] and statuses[c["id"]] == "not_met"):
            return c.get("question") or "Check this criterion with the buyer. " + c["description"]
    return "Check the evidence and confirm the remaining requirements."
