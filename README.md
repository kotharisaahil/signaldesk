# SignalDesk

**Review inbound leads and test routing rules before changing who gets sent to sales.**

A buyer asks to start a pilot next month. They have the right tools, but nobody has agreed to run implementation. Should that inquiry go straight to sales? SignalDesk shows what the buyer confirmed, which requirement is still open, and what to ask next.

![Sample routing decision for Meridian Cloud. Fit and intent pass. The missing project owner sends the lead to discovery.](docs/routing-example.svg)

## Try a policy change

Run locally with Python 3.9+ and a modern browser. The sample needs no API key, dependencies or paid requests.

```sh
git clone https://github.com/kotharisaahil/signaldesk.git
cd signaldesk
python3 -m app.server
```

Open [the sample inbox](http://127.0.0.1:8766/sample). It contains eight fictional inquiries in a temporary database.

1. Open **Meridian Cloud**. Read the inquiry and check the missing project owner under **Evidence**. Confirm the Discovery route and save. **Export** now shows three approved decisions, up from two.
2. Open **Routing policy**. Raise the buying intent threshold from 60 to 90 and choose **Preview changes**.
3. Only **Cobalt Works** changes route. It requests an evaluation but gives no timeline, so its confirmed 70 points fall short of the new threshold. Choose **Keep editing** to leave the policy alone.

Saving a changed policy makes earlier decisions ineligible for handoff. If the evidence definitions still match, rescore the saved evidence locally and review the result again. Changing the target customer or rewriting a criterion requires a fresh assessment.

## Use your own leads

Open [the persistent inbox](http://127.0.0.1:8766/), set up your product and routing policy, then import inquiries or add them individually. Review manually or use optional OpenAI assessment. The model extracts evidence. Python validates citations, calculates score ranges and applies the routing rules.

| Decision | What the reviewer sees |
| --- | --- |
| Can I trust this recommendation? | Quoted evidence, source snapshots, conflicts and missing details for each criterion |
| What changes under a new policy? | Prior and proposed routes and owners, with incompatible assessments flagged |
| What can I hand off? | Approved CSV with the current owner, next step, source record ID and decision history identifiers |

## Hand off a missing prerequisite in HubSpot

When a buyer wants a pilot but has no confirmed implementation owner, the rep needs one question answered. Import a HubSpot contact’s message, review the evidence and preview **Who will own the rollout?** as a task for the contact owner. After confirmation, SignalDesk checks that the task was linked and avoids resubmitting the same handoff.

[Walk through the decision and test the HubSpot integration](docs/hubspot.md)

The integration accepts developer test accounts only. It creates tasks on explicit confirmation and leaves contact properties unchanged. SignalDesk runs on one computer, stores data in SQLite and never contacts buyers.

[Operator guide](docs/operator-guide.md) · [Routing logic and verification](docs/validation.md) · [Example CSV](examples/leads.csv) · [Example policy](examples/product-profile.json) · [License](LICENSE)

Built with Python, SQLite and browser JavaScript. Development included AI assistance with implementation, tests and documentation.
