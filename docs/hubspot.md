# From buyer message to HubSpot task

A buyer wants a pilot next month and already has a compatible help desk. The request sounds urgent. Does that mean the team is ready to run a pilot?

> We sell B2B software. We want to pilot AI replies to customer support tickets next month. We use Zendesk with an approved knowledge base.

With the [example policy](../examples/product-profile.json), the buyer has confirmed fit and intent. The message leaves one required item open. Nobody has said who will run implementation.

| Decision | Reviewer sees |
| --- | --- |
| Fit | 100 of 100 confirmed |
| Intent | 100 of 100 confirmed |
| Readiness | 50 confirmed, up to 100 possible |
| Route | Discovery |
| Proposed task | Who will own the rollout? |
| Assignee | The existing owner of the HubSpot contact |

The person who owns the CRM contact works on the sales side. The missing owner is on the buyer's side. Conflating the two would send an unready inquiry to sales.

## Why add a separate review step?

HubSpot already offers [scoring](https://knowledge.hubspot.com/scoring/build-lead-scores), [record tests and distribution previews](https://knowledge.hubspot.com/scoring/test-records-in-scoring-tools), [AI workflow prompts](https://knowledge.hubspot.com/workflows/use-ai-to-manage-data-in-workflows) and [task creation](https://knowledge.hubspot.com/tasks/create-tasks). Use those directly when a form already captures every prerequisite and the next action is unambiguous.

SignalDesk is for teams that receive free-text inquiries and want to review **which words support each claim, what remains unknown and which accounts would change hands under a different rule**. Reviewers can replay the same evidence under different weights without another model request. A sales rep receives the next question through HubSpot. The local workspace retains the evidence and decision history.

A useful comparison is to run the same inquiries through a simple form-triggered task and this review process. Count unnecessary follow-ups, missed buyer commitments, time spent reviewing and duplicate tasks. Extra review is worthwhile only if the improvement justifies that time. No sales outcomes have been measured.

## Try the handoff without an account

From the repository root, run the [integration checks](../tests/test_hubspot.py).

```sh
python3 -B -m unittest discover -s tests -p 'test_hubspot.py' -v
```

These use a temporary database and an in-memory substitute for HubSpot. The example above uses manually labeled quotes. The separate sample inbox at `/sample` stays offline and has no CRM controls.

## Connect a developer test account

1. Run `python3 -m app.server` locally. In **Routing policy**, load the example policy from the repository and save it. Use a separate database for a trial, for example `python3 -m app.server --db .data/hubspot-trial.db`.
2. Use a HubSpot developer test account and a private app token with access to [account details](https://developers.hubspot.com/docs/api-reference/legacy/account/account-information/guide), [contacts](https://developers.hubspot.com/docs/api-reference/legacy/crm/objects/contacts/guide), task associations and [task read and creation](https://developers.hubspot.com/docs/api-reference/legacy/crm/activities/tasks/guide). Start with contact read and write scopes for this test. A successful account check verifies the portal only. The individual operations still require permission.
3. Enter the Hub ID and token in **Settings → HubSpot**. Check that the displayed test portal matches. The local server keeps the token in memory and discards it on disconnect or shutdown. Never put a token into a CSV, repository, screenshot or task.
4. Use a fictional test contact with **Company Name**, **Message** and **Contact owner**. Paste its numeric record ID into **Lead inbox → Import HubSpot**. Preview and import. The app requests those three properties and keeps the company, message and source identity locally. It does not fetch email or infer a buyer from an associated company.
5. Assess manually using the buyer's exact words, or separately authorize an OpenAI run. For the example, mark all criteria except Project owner as met and cite the supporting text. Leave Project owner unknown. Check the evidence, then confirm Discovery.
6. Choose **Preview follow-up**. Select a future due time in your local time zone. Check the Hub ID, contact, task title, body and numeric owner ID. Only **Create one linked task** submits a write. Verify the contact association and fields in HubSpot. Choose **Check task** to confirm the same ID without creating another task.

## Operating limits and failure handling

- Single operator, one local database, one contact at a time. Only developer test accounts work. There is no polling, bulk sync, lifecycle update, owner reassignment, sequence enrollment or buyer outreach.
- The pilot allows one SignalDesk task per contact. Only current, approved Sales ready and Discovery decisions qualify. A route's internal team label never substitutes for a HubSpot owner ID.
- The app checks the message and company again before handoff. A changed inquiry requires a fresh import. A changed owner, due date or decision invalidates the task preview. Existing tasks are never overwritten. CSV and manual leads cannot acquire a CRM link by supplying a record ID.
- Before posting, the app reads associated tasks and checks for a title starting with `[SignalDesk] `. Incomplete results, multiple matches or mismatched fields stop the handoff. More than 100 associations require manual review. Task creation uses the HubSpot-defined [task-to-contact association 204](https://developers.hubspot.com/docs/api-reference/latest/crm/associations/associate-records/guide).
- A durable reservation prevents a second submission from the same database during a double-click, restart or ambiguous timeout. If the result is uncertain, inspect HubSpot and repeat the original preview. A matching task can be verified without another POST. If no task appears, reconcile manually. Do not clear the reservation or switch databases to force a retry. Independent installations cannot guarantee exactly-once delivery.
- The approved CSV is a separate export and can include leads with tasks. Avoid reimporting those rows as follow-ups. Treat the local database and exports as sensitive.
