# autosign slice 0: prerequisites tracker

Tracker for AUT-2725 (ADR-0049 section 13, slice 0). Human task: this page prepares the asks and options; it records no AUTOSCAN answers yet. Answers go into [ADR-0049](../01-ADR/2026-12-18-autosign-e-signature-integration.md) section 12 once received.

## 1. Demo API user (O2)

| Step | Owner | State |
| --- | --- | --- |
| Request a dedicated API user (UserId + API key) for `https://demo.autosign.app` from AUTOSCAN | PO | open |
| Ask whether automated contract and e2e tests are allowed (call volume, retention on the shared demo, version, O12) | PO | open |
| Store the key as a QA secret in Secret Manager. Never in Linear, chat or the repo | Infra | open |
| Record the secret **name** (not the value) in AUT-2725 | Infra | open |

## 2. Questions for AUTOSCAN

Send as one message. Wording is in ADR-0049 section 12; priority order:

1. **O1 (blocker for any go-live):** how does a cloud system reach `/api` of a dealer installation? Public Endpoint, IP allowlist or AUTOSCAN-hosted installation (licence, `App` component only)?
2. O2, O12: demo API user, test usage, installation version, coexistence with incadea.
3. O3, O6, O10, O19, O20: void/cancel and repeated `PUT`, pending-list semantics and limits, checkbox/radio field values and `1003` conditions, folder id format, error bodies on 400/404.

Verify on the demo once the API user exists: `1003` with an uploaded consent form and `1004` with ACP's folder id format.

## 3. Questions for PO and legal

O11, O13 to O18, O21, O22 (see ADR-0049 section 12). Engineering defaults are listed there; each needs an accept or change decision.

## 4. AVV (dealer to AUTOSCAN GmbH)

Required when the dealer uses the Public Endpoint or an AUTOSCAN-hosted installation (ADR-0049 section 11). Legal supplies the contract text; the template should cover at least:

- subject, duration, nature and purpose (e-signature of estimates and privacy declarations);
- data categories (customer names, emails, signed PDFs, signing metadata) and data subjects (workshop customers);
- instructions, confidentiality, technical and organisational measures;
- sub-processors, hosting location, third-country transfers;
- support for data-subject requests, deletion and return at contract end (autosign API has no delete, so the dealer's process applies);
- breach notification, audits, liability.

State: open, owner legal. Same rule as ADR-0044 section 2.

## 5. Network path decision

| Option | Pros | Cons |
| --- | --- | --- |
| A. Static egress IP (Cloud NAT) plus dealer-side IP allowlist on `/api` | Dealer keeps its installation and data; matches the "block `/api` externally" checklist | Cloud NAT and a reserved IP cost money and need Cloud Run VPC egress for all outbound traffic of the service; each dealer must configure its firewall |
| B. AUTOSCAN-hosted installation (as `demo.autosign.app`) | No per-dealer network setup; `/api` already HTTPS with Basic/Bearer | AUTOSCAN becomes processor (AVV mandatory); licence and hosting terms unknown (O1) |
| C. Public Endpoint tunnel | No dealer firewall change | Only valid if it exposes `/api` with API-user auth (unconfirmed, O1) |

Recommendation: decide after AUTOSCAN answers O1. B needs no infrastructure change; A is only worth building if dealers must keep their own installation. Do not provision Cloud NAT before that answer (see the Redis note in `socketio-redis-scaling-runbook.md`: VPC egress adds cost).

## 6. Demo verification script (AUT-2737)

Manual, never in CI. Needs the QA secret from section 1 (`AUTOSIGN_DEMO_USER_ID`, `AUTOSIGN_DEMO_API_KEY`; the base URL must be `demo.autosign.app`). Without it the script stops with exit code 2 before any network call.

1. `cd apps/core-api && npx tsx scripts/autosign-demo-verify.ts [--tablet-client-id <uuid>]` runs about 15 calls with test data (O19 folder ids, O10/`1003` upload variants, O20 error bodies, O6/O7 on a pending folder, optional tablet push) and prints a protocol without keys, URLs, field texts or PDF content. It prints the id of one form folder to sign.
2. Sign that folder in the demo UI (the script never prints signing links).
3. `npx tsx scripts/autosign-demo-verify.ts --signed <folderId>` reads the returned form field values (O10), acknowledges twice (O7) and sends a `PUT` to the signed folder (O3).
4. Paste the protocol into the PR that updates ADR-0049 (P3, P7, O3, O6, O7, O10, O19, O20, decision upload vs. `fileTemplateId`). The script acknowledges only folders it created itself: `--signed` skips any folder whose reference is not its own, and phase 1 probes `3004` on a second pending folder, not on the one to sign.

## Definition of done (AUT-2725)

- [ ] Demo API user stored as QA secret; secret name in the issue
- [ ] Answers entered in ADR-0049 (PR linked)
- [ ] Decision or documented AUTOSCAN answer for O1
