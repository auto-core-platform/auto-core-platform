# autosign integration runbook

Operations guide for the autosign e-signature integration ([ADR-0049](../01-ADR/2026-12-18-autosign-e-signature-integration.md), AUT-2738). It covers a paused connection, an integrity alert, a late signature, failed requests, rotating the API key, moving to another installation, and the evidence purge. The dealer-facing setup is in the docs site page "Unterschreiben mit autosign" (`docs-site/integrations/autosign.mdx`). The slice 0 prerequisites are in [autosign-slice-0-prerequisites.md](autosign-slice-0-prerequisites.md).

No secret, key, signing link or customer data belongs in a ticket, a chat or this page. Use ids (connection id, request id) and stable codes only.

## Jobs and where to look

| Job | Schedule (Europe/Vienna) | Does |
| --- | --- | --- |
| `autosign-signature-sync` | every 2 minutes | polls pending folders per connection (at most 50 per connection and run), applies them once, acknowledges; probes paused connections |
| `autosign-signature-reconcile` | hourly, minute 7 | reads folders not observed for 30 minutes (at most 200 per connection), retries incomplete evidence, checks the pinned version |
| `autosign-evidence-purge` | daily 03:41 | deletes expired signature evidence (see "Evidence purge") |

All three run under `withCronJobLock`, once per tenant. The Scheduler job names and the HTTP trigger are in [core-api-http-cron.md](core-api-http-cron.md).

Metrics are log lines `autosign_metric` with the connection id: `sync_duration`, `pending_backlog`, `signed_applied`, `late_signatures`, `integrity_alerts`, `dispatch_failures` (with a code). Sentry alerts: `INTEGRITY_ALERT`, `PROVIDER_REJECTED`, `CONNECTION_PAUSED`.

Healthy state: `pending_backlog` is 0 after a run, or falls from run to run. A backlog that stays above 0 for several runs means autosign answers slower than folders arrive, or runs fail (check `last_sync_outcome` on the connection).

## Paused connection

Symptom: staff see "autosign-Verbindung unterbrochen", OWNER and ADMIN got a push (`AUTOSIGN_CONNECTION_PAUSED`), Sentry `CONNECTION_PAUSED`, `autosign_connections.paused_at` is set.

Cause is in `paused_reason`:

- `SYNC_FAILURES`: three sync runs in a row failed (installation unreachable, timeout, TLS or DNS problem, 5xx).
- `UNAUTHORIZED`: autosign answered 401 or 403 (API key replaced or revoked in autosign, API user disabled).

What happens while paused: nothing is polled and nothing is dispatched; new requests wait in `PREPARING`. Nothing is lost: autosign keeps signed folders acknowledgement-pending, and the first run after the resume applies them once each.

Steps:

1. Check the installation is reachable from the internet on HTTPS port 443 (the dealer's reverse proxy or firewall allows ACP's egress address; `/api` is reachable, `/swagger` and `/internal` stay blocked).
2. For `UNAUTHORIZED`: check the API user in autosign and replace the key in Settings, autosign, "Schlüssel ersetzen" (see "Rotating the API key").
3. Press "Verbindung testen". A `200` from `GET /api/clients` clears the pause, writes an audit row and notifies OWNER and ADMIN (`AUTOSIGN_CONNECTION_RESUMED`).
4. Otherwise the health probe retries on its own at 5, 15 and 30 minutes, then hourly (`next_probe_at`, `probe_attempts`). No manual database change is needed.
5. After the resume, watch `pending_backlog` fall to 0 over the next runs.

## Integrity alert

Symptom: Sentry `INTEGRITY_ALERT`, metric `integrity_alerts`, request with `integrity_alert_at` set and a history event `INTEGRITY_ALERT`; staff see a warning on the card.

Two causes:

- **Version mismatch:** the folder in autosign has a version other than the one ACP pinned when it sent the document, so someone changed or re-sent the folder outside ACP. ACP applies nothing and acknowledges the folder `Error`.
- **Control-field mismatch** (privacy declaration): the signed form's hidden control fields differ from the request. Nothing is written to the consent ledger; the request keeps its evidence.

Steps:

1. Read the request history (event details carry the pinned version id and the code, never names).
2. Ask the dealer whether somebody edited or re-pushed the folder in the autosign UI.
3. Do not edit `SignatureRequest` rows. Ask the advisor to send the document again ("Neu senden"). The new request replaces the old one (`replaces_request_id`); the old one stays as proof.
4. If this repeats for one installation, treat it as a setup problem (another system writes into the same folders) and escalate to the engineering on-call.

## Late signature

Symptom: `late_signatures` metric, `late_signature_at` set, staff see "Unterschrift auf ersetzter Version eingegangen".

A late signature is a signature that arrived after ACP no longer accepts it: the request was `CANCELLED` or `FAILED`, the estimate was already decided another way, a newer version exists, or a link signature was polled after `valid_until`. ACP stores the signed PDF and evidence, applies **no** approval or consent, and acknowledges `Success` ("superseded in ACP").

Steps:

1. Open the request: the card shows signee, time and the stored signed PDF.
2. The advisor decides: record the customer's decision on the estimate (`IN_PERSON`) or send the current version again.
3. Nothing to repair in the database. A second signature of the same folder never creates a second approval or consent event.

## Failed requests

List: Settings, autosign, "Fehlgeschlagene Anfragen" (`GET /api/settings/integrations/autosign/connections/:id/failed-requests`).

`FAILED` is the terminal dead-letter state. `last_error_code` and `last_error_type` carry autosign's `code` and `type`, never its message text.

| Code or type | Meaning | Action |
| --- | --- | --- |
| `PROVIDER_UNAVAILABLE` | autosign did not answer for 24 hours or after 8 attempts | check reachability, then "Erneut versuchen" |
| `PROVIDER_REJECTED` (`1003`, `1004`) | autosign refuses the document or folder id | engineering: this is a contract problem, not a retry case |
| `CLIENT_UNKNOWN` | no tablet registered or chosen | register a tablet or send by link, then retry |
| document too large | more than `max_total_document_megabytes` | reduce the document or raise the limit to match the installation |

"Erneut versuchen" creates a new request; the failed one stays. A dispatch with an unknown outcome never sends a second `PUT` while the folder exists: it reads the folder first.

## Rotating the API key

1. In autosign create or reset the key of the dedicated API user (never reuse another system's user).
2. In ACP: Settings, autosign, "Schlüssel ersetzen" → paste the new key. ACP stores it envelope-encrypted; it is never shown again, logged or audited in clear. Replacing the key probes the installation at once.
3. If the connection was paused with `UNAUTHORIZED`, a good probe resumes it.
4. Remove the old key in autosign only after the probe passed.
5. Never put the key in a ticket or chat. If one leaked there, rotate it again.

## Moving to another installation (`retired_at`)

Use when a dealer's autosign moves to a new server or a different API user.

1. Create a **new** connection for the legal entity with the new base URL and API user (do not edit the old one).
2. The old connection is set `retired_at`: no new dispatches go through it, but it is still synced and reconciled until all its requests are terminal; then it stops syncing.
3. While both exist, a folder that belongs to the other connection of the same tenant is skipped without acknowledgement, so neither connection hides the other's folders.
4. Check on the old connection that no request is open (`PREPARING`, `SENT`, `PARTIALLY_SIGNED`) before the old installation is switched off. Open ones can be resent on the new connection.
5. Request evidence in ACP does not depend on the installation; it stays.

## Evidence purge (retention)

Job `autosign-evidence-purge` (daily, 03:41) follows the retention-purge pattern of notes and consent proof. It never downloads or renders anything again.

Paper signatures (AUT-2833) have no request: the job also deletes the scan of a `PAPER` privacy notice receipt once its `retain_until` passed, no consent written from it is still required and there is no `legal_hold`. The receipt keeps hash and recording person, gets `paper_purged_at`, and the audit row has `entity_type` `CustomerPrivacyNoticeReceipt`.

What goes: the stored `signed.pdf` and `evidence.json` objects, and on the request the signed-file columns (`signed_pdf_*`, `evidence_*`) and the signee columns (name, email, location, client name and time zone). What stays: the request row, its status and history, the estimate approval, consent events and receipts. The audit row (`entity_type` `SignatureRequest`, source `autosign-evidence-purge`) records each purge.

| Kind | Evidence goes when |
| --- | --- |
| KVA | the estimate version's `retain_until` has passed (it is extended when the order is invoiced) and neither the version nor the request is on `legal_hold` |
| Privacy declaration | its receipt and every consent that references the request have passed `retain_until` (no open end date) and none is on `legal_hold` |

A receipt is therefore kept at least as long as the newest consent that references it. A request without a receipt (integrity alert) is never purged. If the request has its own `retain_until`, it must have passed too.

Legal hold: set `legal_hold` on the estimate version, the request, or the consent chain. The purge reads it again right before it deletes, so a hold set a moment earlier wins.

Failure mode: the objects are deleted first and the columns cleared second, so a crash between leaves a request the next run finishes (a missing object is not an error). If the log shows `autosign evidence purge failed for one request` on consecutive days, check storage permissions for the evidence bucket.

## Chaos and load tests

Run before changing sync, dispatch or observation code:

- `npm run test -w core-api -- src/signature/signature-chaos.spec.ts`: timeout after `PUT`, crash between push and version read, download error, acknowledgement error after commit, duplicate polls, refresh and sync at once, pause and resume. Each case must end in exactly one domain effect and a stored signature.
- `npm run test -w core-api -- src/signature/signature-load.spec.ts`: 50+ pending folders per connection, the limit of 50 per run, `pending_backlog` rising and falling.
- `npm run test:e2e:agent` runs the e2e specs `autosign-evidence-purge`, `autosign-health-reconcile` and `workshop-estimate-autosign` among the rest.
