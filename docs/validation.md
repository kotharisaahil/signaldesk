# Routing logic and verification

## How a decision is made

[The engine](../app/engine.py) validates one assessment per criterion. A positive or negative assessment needs a supporting quote in the cited source after whitespace normalization. A conflict requires two distinct citations. Unsupported claims become unknown and produce a warning. Quote matching establishes provenance. A reviewer still has to judge the meaning of the quote and whether the source is credible.

Weights normalize separately within fit, intent and readiness. For each group, the low score is the share of total weight confirmed. The high score also includes unresolved weight. The engine compares unrounded values to policy thresholds. Scores are rule-based points, with no implied likelihood of conversion.

| First applicable condition | Recommendation |
| --- | --- |
| Any conflicting evidence | Review needed |
| A required fit criterion fails or maximum fit falls below threshold | Not a fit |
| Required fit is unknown or confirmed fit falls short | Review needed |
| Required intent fails or maximum intent falls short | Nurture |
| Required intent is unknown or confirmed intent falls short | Discovery |
| Any required readiness criterion is unresolved or fails, or confirmed readiness falls short | Discovery |
| All checks pass | Sales ready |

[Decision logic](../app/decisions.py) separates recommendations from approvals. [SQLite persistence](../app/workspace.py) stores a policy snapshot with each assessment and appends review decisions. A review checks the latest run and current policy inside a write transaction. An older browser tab cannot approve a superseded assessment. A reviewer can override a recommendation with a reason. Any final route of Review needed remains on hold.

## Reproduce the policy change

The [example policy](../examples/product-profile.json) requires an active evaluation worth 70 intent points. A stated start within 90 days adds 30. Cobalt Works requests an evaluation without a date. The resulting intent range is 70–100. Raising the threshold from 60 to 90 leaves fit and readiness unchanged but creates a question about timing.

| Fictional inquiry | Intent threshold 60 | Intent threshold 90 | Deciding evidence |
| --- | --- | --- | --- |
| Meridian Cloud | Discovery | Discovery | Required project owner missing |
| Parallax Systems | Sales ready | Sales ready | Requests demo within a six-week rollout plan |
| Cobalt Works | Sales ready | Discovery | Evaluation requested, timeline unknown |
| Rowan Supply | Not a fit | Not a fit | Explicitly outside the target market |
| Fieldstone | Review needed | Review needed | Business type unknown |
| Lattice Harbor | Nurture | Nurture | Explicitly defers evaluation |
| Northline Data | Sales ready | Sales ready | Pilot in 30 days with an owner and required tools |
| Oakwell Studio | Unassessed | Unassessed | Excluded from the preview |

Only Cobalt Works changes recommendation. All seven assessed leads would need review under the changed policy. Preview alone leaves the two initial approvals intact. Policy changes never apply a reviewer override automatically to a new run.

## Run the checks

From the repository root, run the decision tests alone or the full suite.

```sh
python3 -B -m unittest discover -s tests -p 'test_decisions.py' -v
python3 -B -m unittest discover -s tests -v
```

The HTTP tests start temporary loopback servers. Provider and website tests use controlled responses. The tests need no API key or external network connection.

- [Decision tests](../tests/test_decisions.py) cover the table above, policy preview, evidence reuse, stale approvals, override reasons, matching CSV and brief output, duplicate imports and sample isolation.
- [HubSpot tests](../tests/test_hubspot.py) cover account isolation, message changes, review and owner checks, association verification, simultaneous submissions, restarts and lost responses with a simulated portal. See the [live acceptance steps](hubspot.md).
- [Application tests](../tests/test_reusable.py) exercise custom policies, quote handling, threshold boundaries, website retrieval constraints, provider failures, cancellation, storage and HTTP workflows.
- [Legacy tests](../tests/legacy/) preserve regression coverage for the earlier fixed-rule implementation. The running app never imports that code.

## What remains unmeasured

The example assessments are authored fixtures. These checks measure rule behavior and data handling. They cannot establish extraction accuracy, time saved or pipeline lift.

To evaluate a real workflow, freeze the policy and have two reviewers label a held-out set of past inquiries using only information available at intake. Resolve disagreements before comparing routes. Report unsupported claims, sales-ready leads rejected by reviewers, missed qualified leads, holds and median review time against the current process. Inspect errors by criterion before changing a threshold.
