# Operating SignalDesk

## Set up a workspace

Start the [local server](../README.md#try-a-policy-change) and open the root URL for a persistent workspace. The separate `/sample` inbox uses fictional data and resets when the server stops. It permits manual assessments, policy edits, reviews and downloads. It disables lead imports, website retrieval and AI calls.

In **Routing policy**, enter the product, prerequisites and target customer. Configure 3–12 criteria across fit, buying intent and readiness. For each criterion give a positive statement that an inquiry could support or contradict. Use a required flag only when a strong score on another criterion cannot compensate for a missing prerequisite. An optional follow-up question tells the reviewer what to ask.

For example, a requirement that someone owns implementation can be satisfied by “Our support operations manager will run the pilot.” A target date alone leaves ownership unknown.

Choose an owner for each of the five routes. These are labels for handoff. Saving a policy never sends a notification. Download the policy as JSON to reuse it with a separate database.

## Import inquiries

Use **Add lead** or **Import CSV**. Preview shows new and duplicate counts before anything is written. The UTF-8 file limit is 100 leads and 1.5 MB. Supply a company and at least one of website or inquiry. Extra columns are ignored.

```csv
record_id,company,website,inquiry
IN-1003,Cobalt Works,,"Our company makes accounting software for small businesses. Could we evaluate your product?"
```

Company names and optional record IDs allow 120 characters each. Inquiry text allows 12,000. Keep buyer statements distinct from internal guesses. A website can support customer fit. Only the inquiry or your supplied notes can establish buying intent and readiness.

Duplicate detection compares normalized company, website and inquiry plus the optional case-sensitive record ID. Changing the inquiry creates a separate lead even if the external ID stays the same. Use the exported lead ID to distinguish inquiries and decision ID to deduplicate repeat exports. Preserve identifier columns as text when importing to spreadsheets.

## HubSpot inquiries

[Connect a developer test account](hubspot.md) to import a contact by ID and preview a follow-up for its current owner. Account verification, contact import, optional AI assessment, human approval and task submission are separate actions. The sample workspace cannot connect.

## Review and export

1. Open a lead and choose **Assess manually** or **Run AI**. Website retrieval is optional. For manual assessment, fetch any website evidence you need first.
2. Check quotes against **Sources**. Look for missing or conflicting evidence and choose an appropriate route. Review changes over time under **History**.
3. Confirm the route or use **Change route** and enter a reason. **Review needed** stays on hold. A new assessment starts a new review even if the route stays the same.
4. Choose **Export**. The approved CSV includes reviewed decisions across sales, discovery, nurture and disqualification. Filter by current route or owner before loading a particular team's queue. The all-leads CSV includes unreviewed and outdated records. Evidence JSON includes source text and history. **Brief** downloads a single account in Markdown.

Every export is a snapshot. Downloading a file does not mark records as sent. Before importing elsewhere, check the destination's field mapping, duplicate rules and owner names.

## Change a policy

Preview compares original recommendations before any human overrides. It considers each lead's latest run. A missing proposed route means the saved evidence cannot answer the new question. The preview changes no records.

Saving changes to thresholds, weights, required flags, owner labels or follow-up questions allows local rescoring with the same evidence. Changing product name, description, target customer, criterion IDs, groups, labels or definitions requires fresh assessment. Prior runs retain their original policy. Only decisions on the latest run matching the current policy qualify for export.

## Data handling and costs

- The server listens on 127.0.0.1 for one local user. Keep it private. Host, origin and request-token checks provide no multi-user access control.
- SQLite stores the profile, inquiries, source snapshots, job metadata, runs and reviews in `.data/workspace.db`. The app does not encrypt the file. Stop the server before copying it for backup. Reports cannot restore the database. Store sensitive exports outside version control.
- Website research requests public HTTPS pages directly, starting at the supplied site and following up to two relevant same-site pages subject to access and content limits. Missing or blocked pages leave evidence gaps.
- Optional AI assessment sends the product profile, company, inquiry and selected evidence to OpenAI. The separate record ID field stays local. Remove sensitive details from free text if necessary. Requests set `store: false`. Provider retention terms still apply.
- Enter a key under **Settings** for the current server process or set `OPENAI_API_KEY` in the environment. The app does not load environment files. The default model is `gpt-4.1-mini`. Choose a model that supports structured Responses output. UI keys stay in process memory. Stop the server with Ctrl+C when finished.
- Batches contain up to 20 leads. AI calls can incur charges. Successful runs record tokens and an estimate for the default model using the fixed rates in [provider.py](../app/provider.py). Check current provider billing separately. There are no automatic paid retries. Cancellation skips remaining work and an in-flight call can still finish. Interrupted batches do not restart automatically.

## Command line

This sequence uses a separate database and the fictional inputs. New imports have no approvals, so the first approved export has just a header. Open the same database in the browser to review the records.

```sh
python3 -m app.cli --db .data/trial.db configure examples/product-profile.json
python3 -m app.cli --db .data/trial.db import examples/leads.csv
python3 -m app.cli --db .data/trial.db list
python3 -m app.cli --db .data/trial.db export .data/approved.csv --approved
python3 -m app.server --port 8770 --db .data/trial.db
```

For a paid run with a privately configured key, use `python3 -m app.cli --db .data/trial.db run --pending --limit 5 --inquiry-only --allow-provider`. Omit `--inquiry-only` to enable website research. Choose individual records with repeated `--lead ID` instead of `--pending`. CLI runs appear in lead history outside the UI batch list. Exporting over an existing file requires `--overwrite`.
