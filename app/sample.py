"""Isolated fictional inquiries with authored evidence. No external services."""
import json
from pathlib import Path

from .engine import score, validate_assessments
from .pipeline import inquiry_source

# Each entry supplies evidence for the six criteria in product-profile.json.
# A missing statement means unknown. A tuple represents an explicit negative.
CASES = [
    ("Meridian Cloud", "We sell billing software to logistics teams.",
     "Our service desk wants help drafting replies to customer tickets.",
     "Can we pilot this with our support team?", "We want to start next month.",
     None, "We use Zendesk with an approved knowledge base."),
    ("Parallax Systems", "We build inventory software for wholesalers.",
     "We need suggested answers for customer support.",
     "Please schedule a product demo.", "Our target start is in six weeks.",
     "Support operations will run the rollout.", "We use Intercom with an approved help center."),
    ("Cobalt Works", "Our company makes accounting software for small businesses.",
     "We are comparing tools for drafting support replies.",
     "Could we evaluate your product?", None,
     "Our implementation manager will own setup.", "Our approved knowledge base is in Zendesk."),
    ("Rowan Supply", ("We distribute plumbing supplies and do not sell software.",),
     "We need help writing responses to product returns.", "Can we book a demo?", None, None, None),
    ("Fieldstone", None, "I want to speed up our support replies.", "Could I get a demo?", None, None, None),
    ("Lattice Harbor", "We sell risk management software to banks.",
     "We are gathering ideas for drafting replies to support requests.",
     ("We are not evaluating tools right now.",), None, None, None),
    ("Northline Data", "We provide forecasting software for retailers.",
     "We would like AI to draft customer service replies.",
     "Can we run a pilot?", "We want to begin in 30 days.",
     "Our customer experience lead owns deployment.", "We maintain an approved knowledge base in Zendesk."),
    ("Oakwell Studio", "We make design software for engineering teams.",
     "We need an assistant for our support inbox.", "Please send evaluation details.", None, None, None),
]


def load_examples(store):
    if store.setting("profile") or store.leads():
        raise ValueError("Samples require a separate empty workspace.")
    path = Path(__file__).resolve().parents[1] / "examples" / "product-profile.json"
    policy = store.save_profile(json.loads(path.read_text()))
    for number, (company, *items) in reversed(list(enumerate(CASES, 1))):
        quotes = [x[0] if isinstance(x, tuple) else x for x in items]
        inquiry = " ".join(q for q in quotes if q)
        lead_id = store.import_rows([dict(company=company, inquiry=inquiry,
                                          record_id="IN-{:04d}".format(1000+number))])["added"][0]
        if number == len(CASES):
            continue
        sources = inquiry_source(store.lead(lead_id))
        supplied = []
        for c, value, quote in zip(policy["criteria"], items, quotes):
            status = "unknown" if not value else "not_met" if isinstance(value, tuple) else "met"
            supplied.append(dict(criterion_id=c["id"], status=status,
                                 reason={"met": "The inquiry confirms this criterion.",
                                         "not_met": "The inquiry rules this out.",
                                         "unknown": "The buyer has not supplied this information."}[status],
                                 citations=[dict(source_id="inquiry", quote=quote)] if value else []))
        assessments, warnings = validate_assessments(policy, sources, supplied)
        run = store.save_run(lead_id, dict(profile=policy, sources=sources, assessments=assessments,
                                            warnings=warnings, result=score(policy, assessments), usage={},
                                            method="sample", duration_seconds=0))
        if number in (6, 7):
            store.review(run["id"], run["result"]["route"], "")
