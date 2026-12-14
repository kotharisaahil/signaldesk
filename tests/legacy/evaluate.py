"""A reproducible fixture check. This is not an independent model benchmark."""
import json
from pathlib import Path
from .qualification import baseline, qualify

ROOT = Path(__file__).resolve().parent


def evaluate():
    leads = json.loads((ROOT / "data" / "leads.json").read_text())
    expected = json.loads((ROOT / "data" / "expected_routes.json").read_text())
    cases = [{"id": lead["id"], "company": lead["company"], "expected": expected[lead["id"]],
              "route": qualify(lead)["route"], "baseline": baseline(lead)} for lead in leads]
    return {"total": len(cases), "correct": sum(c["route"] == c["expected"] for c in cases),
            "baseline_correct": sum(c["baseline"] == c["expected"] for c in cases),
            "manual_review": sum(c["route"] == "Manual review" for c in cases), "cases": cases,
            "limitation": "Authored demo fixtures, not held-out evidence of real-world performance. No live AI extraction."}
