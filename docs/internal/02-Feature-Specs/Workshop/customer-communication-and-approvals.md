---
title: "Customer Communication & Approvals (Kostenvoranschlag)"
date: "2026-10-02"
module: Workshop
status: draft
linear-project: "https://linear.app/auto-core-platform/project/customer-communication-and-approvals-49b9200f083b"
linear-milestone: "0 — Spec & ADR"
tags:
  - feature-spec
  - workshop
  - estimate
  - notifications
  - dsgvo
---

# Customer Communication & Approvals (Kostenvoranschlag)

## Summary

Epic 3 lets a service advisor create a **non-binding Kostenvoranschlag** from a `WorkshopOrder`, render a branded PDF, send a **transactional** email with an approval link, capture customer or advisor-recorded approval with audit evidence, warn on material overruns, and notify the customer when the vehicle is ready — without sending marketing messages (Epic 7 owns consent). Architecture is defined in [ADR-0025](../../01-ADR/2026-10-02-customer-communication-and-approvals.md). **No implementation** may ship until this spec, ADR-0025, and Dejan’s product-owner checkbox on [AUT-353](https://linear.app/auto-core-platform/issue/AUT-353) are satisfied. Customer-facing send (email/link) stays behind a **feature flag** until lawyer-approved copy and open legal items below are closed.

Research memos 02–05 informed the amended decisions ([AUT-360](https://linear.app/auto-core-platform/issue/AUT-360) amendments comment, 2026-10-02). **This document is not legal advice.**

---

## Product owner approval

Required before [AUT-354](https://linear.app/auto-core-platform/issue/AUT-354) and sibling Epic 3 code tickets start:

- [ ] **Approved by** _________________________ **(name)** on _________________________ **(date)**

---

## User Stories

- As a **service advisor**, I want to **create and send a Kostenvoranschlag from a workshop order** so that **the customer can approve work in writing before major spend**.
- As a **service advisor**, I want to **record a phone or in-person approval** so that **customers without email still have a documented decision**.
- As a **customer**, I want to **open a link, read the estimate, and approve or decline** so that **I do not need an ACP login**.
- As a **service advisor**, I want to **be warned when work exceeds the approved estimate** so that **I can inform the customer and issue a revised KV before invoicing**.
- As a **service advisor**, I want the **customer to receive a ready-for-pickup email** when the order reaches `COMPLETED` so that **pickup is coordinated without promotional content**.

---

## Decisions table

Sources: [AUT-360](https://linear.app/auto-core-platform/issue/AUT-360) (2026-10-02), **amended** by the “Amendments after legal research” comment where noted. Owner **Dejan** unless marked otherwise.

| ID  | Topic                        | Decision                                                                                                                                                                                                                                                                                                                                                                                  | Owner           | Status                              |
| --- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ----------------------------------- |
| D1  | PDF pipeline kind            | New kind **`Estimate`**; entity `WorkshopEstimateVersion`; amend ADR-0007 via ADR-0025; render once on send, never overwrite                                                                                                                                                                                                                                                              | Dejan           | Answered                            |
| D2  | Branding                     | Reuse ADR-0024 `DocumentBrandProfile` read-only; freeze at send; **no** `INVOICE_BRANDING_WRITER_ENABLED`; ADR-0024 addendum in ADR-0025                                                                                                                                                                                                                                                  | Dejan           | Answered                            |
| D3  | Public approval route        | `GET/POST /api/public/estimate-approvals/:token`, UI `/approve/:token`; opaque token, hashed; **expiry = `valid_until` (14 days default)**; re-send = new token; GET repeatable, POST consumes; **no delivery webhooks v1**                                                                                                                                                               | Dejan           | Answered (amended: was 7-day token) |
| D4  | Consent owner                | Epic 7 ([AUT-374](https://linear.app/auto-core-platform/issue/AUT-374)) owns `CustomerConsent`; E3 sends **no marketing**; v1 uses `contact_email_ok` for transactional contact only                                                                                                                                                                                                      | Dejan           | Answered                            |
| D5  | Binding / validity / overrun | **Non-binding** default; free; **14-day** validity (§ 862 ABGB acceptance period, not a statute); **mandatory B2C non-binding declaration** on PDF + approval page; **10 %** default on **gross**, tenant-configurable 0–10 %, triggered from the threshold (decision 2026-12-20, AUT-3871); **overrun_detected_at** / **overrun_notified_at** audit trail + advisor actions; completion and invoice draft blocked until limited to the approved amount or consent recorded | Dejan           | Answered (amended)                  |
| D6  | v1 document scope            | `WorkshopOrder` only; `KV-YYYY-XXXX` + version                                                                                                                                                                                                                                                                                                                                            | Dejan           | Answered                            |
| D7  | Order vs estimate state      | **No** new order status; estimate states `DRAFT`→`SENT`→`APPROVED`\|`DECLINED`\|`EXPIRED`\|`SUPERSEDED`; approval **does not** auto-resume `WAITING_CUSTOMER` tasks                                                                                                                                                                                                                       | Dejan           | Answered                            |
| D8  | ADR-0014                     | Stays **Proposed**; ADR-0025 supersedes **only** notification wording: `WAITING_CUSTOMER` → **internal advisor** notify, not customer email/SMS                                                                                                                                                                                                                                           | Dejan           | Answered                            |
| D9  | Send / approve / snapshot    | Send + advisor-recorded approval: **OWNER/ADMIN/SALES**; TECH **403**; customer via link; snapshot = lines, labor, parts, tax, validity, seller entity, customer, vehicle, recipient email, branding, legal-text version; order changes after approval **do not** alter snapshot; approval **409** only when version not `SENT`, expired, or token invalid (not mere order drift)         | Dejan           | Answered                            |
| D10 | Customer contact             | Recipient = `Customer.email` at send (confirm dialog); no email blocks email send; advisor-recorded still allowed; phone/E.164 in AUT-372                                                                                                                                                                                                                                                 | Dejan           | Answered                            |
| D11 | Providers                    | Email first, SMS later (AUT-372), WhatsApp out; EU-hosted + DPA; shortlist Brevo / Scaleway TEM / Mailjet / SES eu-central-1; default **Brevo** until AUT-362; per-message cost = AUT-362                                                                                                                                                                                                 | Dejan / AUT-362 | Answered (DPA detail open)          |
| D12 | Ready event                  | `WORKSHOP_ORDER_READY` on `COMPLETED`; once per transition; resend audited                                                                                                                                                                                                                                                                                                                | Dejan           | Answered                            |
| D13 | Retention                    | At send: **`retain_until`** = 31 Dec (year + 3); on order **`INVOICED`**: extend to 31 Dec (year + 7); legal hold; restricted access after erasure request; IP/UA `approved_at + 3y`; outbox body 90d; **not** “bucket config only” (amends ADR-0007)                                                                                                                                     | Dejan           | Answered (amended)                  |
| D14 | Evidence package             | Version id, content hashes, token id, timestamps, IP, UA, legal text version, typed name + checkbox, confirmation email + provider ids; open tracking off until D26; never “digital signature”                                                                                                                                                                                            | Dejan           | Answered (added)                    |
| D15 | `intake_channel`             | `IN_PERSON` \| `REMOTE_ONLY` on order; FAGG distance-contract mode for B2C `REMOTE_ONLY`, built with AUT-4239, switched off until a lawyer has approved the texts (see below)                                                                                                                                                                                                                | Dejan           | Answered (added)                    |
| D16 | Notification class           | Estimate / approval confirmation / ready = **transactional** if non-promotional (Art 6(1)(b)); Pickerl/review = **marketing** → Epic 7; checklist R1–R13 in AUT-357                                                                                                                                                                                                                       | Dejan           | Answered (amended)                  |
| D17 | Hard block at invoice        | Hard block: completion, invoice draft, regenerate and issue stop until the order is limited to the approval or the consent is recorded                                                                                                                                                                                                                                                    | Dejan           | Answered (2026-12-20, AUT-3871)     |
| D18 | B2C overrun default %        | **10 % gross**, triggered from 10 %; after a decline the system always asks; new work always needs consent (not reviewed by a lawyer)                                                                                                                                                                                                                                                      | Dejan           | Answered (2026-12-20, AUT-3871)     |
| D19 | Lawyer copy                  | Non-binding declaration wording, button text, tolerance sentence                                                                                                                                                                                                                                                                                                                          | Lawyer          | **Open**                            |
| D20 | FAGG scenario A              | Remote intake criteria; distance contract triggers. AUT-4239 was built without a lawyer review (see below)                                                                                                                                                                                                                                                                                | Lawyer          | **Open**                            |
| D21 | Werkvertrag timing           | Contract concluded at intake vs approval                                                                                                                                                                                                                                                                                                                                                  | Lawyer          | **Open**                            |
| D22 | Evidence sufficiency         | Click approval vs written/phone                                                                                                                                                                                                                                                                                                                                                           | Lawyer          | **Open**                            |
| D23 | Message classification       | Confirm transactional vs marketing for each template                                                                                                                                                                                                                                                                                                                                      | Lawyer          | **Open**                            |
| D24 | DSGVO bases                  | Art 6(1)(b)/(f); IP/UA 3-year period                                                                                                                                                                                                                                                                                                                                                      | Lawyer          | **Open**                            |
| D25 | AVV / vendors                | Tenant AVV, sub-processor register, SCC/TIA for US vendors                                                                                                                                                                                                                                                                                                                                | Dejan / AUT-362 | **Open**                            |
| D26 | Tracking pixels              | TKG § 165 Abs 3                                                                                                                                                                                                                                                                                                                                                                           | Lawyer          | **Open**                            |
| D27 | Non-invoice retention        | Which documents fall under § 212 UGB / § 132 BAO                                                                                                                                                                                                                                                                                                                                          | Steuerberater   | **Open**                            |
| D28 | Erasure model                | Tombstone/restriction after Art 17 request                                                                                                                                                                                                                                                                                                                                                | Lawyer          | **Open**                            |
| D29 | Backups                      | Retention vs erasure in backups                                                                                                                                                                                                                                                                                                                                                           | Lawyer          | **Open**                            |

### D15 / D20: private remote orders (AUT-4239)

**Switched off in every country**, production included, until a lawyer has approved the texts (`DISTANCE_CONTRACT_COUNTRIES`, unset by default). While off, the approval page offers no online order in this case. Open legal points: the self-written mandatory information leaves gaps against § 4 FAGG; the checkbox says "Rücktrittsrecht", the official instruction "Widerrufsrecht"; a repair order with parts is treated as a service contract.

- Only private customers who order remotely; companies and in-shop customers see nothing of it.
- Before the order button: mandatory information, withdrawal instruction and official model form, also mailed; a voluntary, unticked request to start before the 14 days end. Without it the order still works and the planner proposes only later slots.
- For 14 days: “Vertrag widerrufen”, then “Widerruf bestätigen” on the same page without login, with an immediate receipt with date and time. The workshop sees it on the order and gets a task.

Open: public holidays do not move the end of the period; manual planner drag and work start are not blocked; no lawyer has reviewed it (D20).

---

## Explicit rules (send, approve, snapshot, order changes)

### Who may send

- Roles: `OWNER`, `ADMIN`, `SALES` only. `TECH` (and mechanic tablet identities) receive **403** on send, resend, and advisor-recorded approval endpoints.
- Preconditions: authorized workshop order; estimate version in `DRAFT` to send; for **email** channel, recipient email required (from confirm dialog); `contact_email_ok` should be true when advisor records that the customer provided the address for order communication.
- **Feature flag:** `CUSTOMER_ESTIMATE_SEND_ENABLED` (name TBD in implementation) must be on for any real customer email/link send until legal sign-off.

### Who may approve

- **Customer:** valid token, POST with mandatory legal blocks and B2C declaration acceptance; records channel `LINK`.
- **Advisor:** `OWNER` / `ADMIN` / `SALES` records channel `ADVISOR_RECORDED` with method, note, and timestamp.
- Partial approval is **out of v1**; advisor creates a revised estimate version instead.

### What is snapshotted

At **send** (`DRAFT` → `SENT`), persist immutable JSON (and PDF bytes separately):

- All display lines (parts, labor), quantities, unit prices, discounts, tax breakdown, gross totals.
- `estimate_number`, `version`, `valid_from`, `valid_until`, legal-text version identifiers.
- Seller `LegalEntity` block (name, address, tax ids as shown).
- Customer name, address, vehicle registration/VIN as shown, **recipient_email**.
- Frozen branding snapshot per ADR-0025 §3.
- `content_sha256` of canonical snapshot.

### Order changes after approval

- Live `WorkshopOrder` / task / line edits **never** rewrite an approved or sent snapshot.
- If the order total exceeds approved total × (1 + tenant overrun threshold) or material new lines appear, surface overrun UI and require notification and/or revised estimate per D5.
- Customer approval answers **404** for an unknown link, and **410** for an expired, used or superseded link (also when the version is past `valid_until`, which marks it `EXPIRED`), following ADR-0025 §7. It answers **409** when the version is no longer `SENT` for another reason (already `APPROVED` or `DECLINED`). Advisor approval follows the same version rule. Post-send order line changes alone do not trigger any of these; use the overrun flow (D5).

---

## DSGVO and WKO Merkblatt (not legal advice)

Engineering follows the **WKO Merkblatt** guidance on customer data and marketing as a **product checklist**, not as legal counsel:

- **Separate purposes:** order-related messages (estimate, approval confirmation, ready notice) are processed for contract performance; **voluntary marketing** (newsletters, Pickerl reminders, review requests) requires its own legal basis and is **out of Epic 3**.
- **No OEM / third-party data sharing** without explicit customer consent (Epic 7 spec).
- **Processor role:** ACP acts as processor; workshop is controller — tenant AVV (Art 28), sub-processor list with change notice, DPAs with email/SMS vendors ([AUT-362](https://linear.app/auto-core-platform/issue/AUT-362), checklist R1–R13 on [AUT-357](https://linear.app/auto-core-platform/issue/AUT-357)).
- **Data minimization on public page:** token lookup returns only estimate projection fields required to decide.
- **Erasure vs retention:** honour `retain_until` and legal hold; after erasure request, **restrict access** until retention expires (Art 17(3)(b) DSGVO); delete or irreversibly anonymise thereafter (Art 5(1)(e)).
- **Transactional email** only without promotional banners, cross-sell, or “book next service” content; otherwise treat as marketing (consent / soft opt-in per Epic 7).

---

## Legal review (lawyer / Steuerberater)

Confirm before removing the customer-send feature flag:

1. Wording of the **non-binding declaration** and any tolerance sentence (KSchG § 5 Abs 2, § 1170a ABGB).
2. ~~Default overrun guide and gross vs net measurement~~: decided 2026-12-20 (10 % gross, AUT-3871).
3. ~~**Hard stop** at invoicing vs warning-only~~ Answered (AUT-3871): hard stop, see D17.
4. **FAGG** scenario A: `REMOTE_ONLY` criteria; distance-contract pack on approval page.
5. When the **Werkvertrag** is concluded (intake vs approval).
6. Whether the **evidence package** is sufficient for disputes.
7. Classification of **estimate / ready** templates as transactional vs marketing; Pickerl/review as marketing.
8. **Art 6(1)(b)/(f)** bases and **3-year** IP/UA retention.
9. **Tenant AVV**, vendor choice (SCC/DPF, transfer impact assessment).
10. **Tracking pixels** in email (TKG § 165 Abs 3).
11. Which **non-invoice documents** fall under § 212 UGB / § 132 BAO.
12. **Tombstone/restriction** model for erasure requests.
13. **Backups** vs deletion obligations.

---

## Database Impact

### Migration rule (mandatory)

- **Expand-only:** new tables, new nullable columns, new enum values with safe defaults only.
- Migrations deploy to **production before** application code that reads new columns (no staging environment).
- Backward compatible: previous app revision must keep running if deploy order is migration → API → web.

### New entities (conceptual — detail in implementation tickets)

| Entity                    | Purpose                                                                           |
| ------------------------- | --------------------------------------------------------------------------------- |
| `WorkshopEstimate`        | Header per workshop order (number `KV-YYYY-XXXX`, tenant scope)                   |
| `WorkshopEstimateVersion` | Versioned content, status, PDF fields, snapshot JSON, validity, branding snapshot |
| `EstimateApproval`        | Decision row (channel, evidence fields, advisor or link metadata)                 |
| `EstimateApprovalToken`   | Hashed token, `valid_until`, consumed_at                                          |
| `NotificationOutbox`      | Domain-event-driven send queue                                                    |
| `NotificationDeliveryLog` | Provider ids, metadata (bodies purged per D13)                                    |

### Modified entities

| Entity                              | Change                                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------- |
| `WorkshopOrder`                     | `intake_channel` (`IN_PERSON` \| `REMOTE_ONLY`); optional overrun summary fields or derived views |
| `Customer`                          | `contact_email_ok` NOT NULL DEFAULT false (expand-only)                                           |
| `FinanceSettings` or sequence table | `KV` counter per year (ADR-0009)                                                                  |

### Deletion Policy Impact

Update `docs/deletion-policy.md` in implementation: estimate versions, approvals, tokens, and outbox rows are **not** hard-deletable when linked to retained documents; follow `retain_until` and legal hold.

---

## State machines

### Advisor-recorded decision and overrun (AUT-355, implemented)

- A sent version takes one decision, `APPROVED` or `DECLINED`, by a guarded update from `SENT`. A decision on `DRAFT`,
  `SUPERSEDED`, `EXPIRED`, `APPROVED` or `DECLINED` is refused with 409 and a code of its own. A `SENT` version past
  `valid_until` is marked `EXPIRED` first.
- The amount must equal the version's gross total (422 `ESTIMATE_AMOUNT_MISMATCH`). A decision time must lie between
  sending and now (422 `ESTIMATE_DECISION_TIME_INVALID`).
- The decision writes the evidence row, the audit row (`CREATE`) and the domain event (`CUSTOMER_ESTIMATE_DECIDED`, internal
  in-app, accepted at write time). Nothing is sent. The order gets no new status. The order's estimate badge is derived.
- Overrun: the first detection is recorded when a write changes the estimate lines of the order (task line items, catalog
  lines, part requests, and the agent's proposed lines). Consume, release and pick only lower a quantity or change a
  status, so they never trigger a detection. Its audit row is written as the system. Every read
  still detects the overrun as a backstop, so the detection time is whichever comes first. A new approved version starts a
  new baseline.
- The customer notice must equal the order's current gross total (422 `OVERRUN_AMOUNT_MISMATCH`). The same total cannot be
  noticed twice (409 `OVERRUN_ALREADY_NOTIFIED`). When the total has moved since the last notice, a new notice replaces the
  tracked notice fields. The audit trail keeps every change, and the timeline shows the latest notice.
- The customer reaction is optional. When one is given it must fit the decision: an approval takes `AGREED` or `QUESTIONED`,
  a refusal takes `DECLINED`, `QUESTIONED` or `CALLBACK_REQUESTED` (422 `ESTIMATE_REACTION_MISMATCH`).
- The overrun banner offers "Überarbeiteten Kostenvoranschlag senden" while customer sending is on. It creates the next
  draft and opens the send dialog on it. The send itself stays a separate, confirmed step.
- "Resume waiting tasks" moves `WAITING_CUSTOMER` to `PAUSED` under a guarded update, for an open order, and only for the
  advisor roles. The mechanic continues from `PAUSED` through the existing start transition.
- The invoice warning is advisory: the invoice can still be issued. It shows only while an invoice draft can be issued,
  and only to OWNER, ADMIN and SALES, the roles that read estimates.

### Workshop order (unchanged v1)

`SCHEDULED` → `INTAKE` → `IN_PROGRESS` → `COMPLETED` → `INVOICED` (see [[workshop-order-lifecycle]]).

### Estimate version

`DRAFT` → `SENT` → `APPROVED` | `DECLINED` | `EXPIRED` | `SUPERSEDED`

- `SUPERSEDED` when a newer version is sent.
- `EXPIRED` when `valid_until` passes without decision (batch or on-access).

### Workshop task (unchanged)

`WAITING_CUSTOMER` remains task-level; approval does not auto-transition tasks.

---

## API Contract Changes (planned)

Implementation tickets must follow OpenAPI contract-first (ADR-0010). Expected surface:

| Method   | Route                                                | Purpose                              |
| -------- | ---------------------------------------------------- | ------------------------------------ |
| POST     | `/api/workshop/orders/:id/estimates`                 | Create draft                         |
| POST     | `/api/workshop/estimates/:versionId/send`            | Snapshot, PDF enqueue, token, outbox |
| POST     | `/api/workshop/estimates/:versionId/approve-advisor` | Advisor-recorded decision            |
| GET/POST | `/api/public/estimate-approvals/:token`              | Public view / decide                 |
| POST     | `/api/workshop/orders/:id/overrun/notify`            | Record customer informed (AUT-355, implemented) |
| POST     | `/api/workshop/orders/:id/tasks/resume-waiting`      | Resume waiting tasks (AUT-355, implemented) |
| POST     | `/api/notifications/outbox/replay`                   | Admin replay (guarded): owner or admin only. Built in AUT-356 phase 6; a failed estimate email is refused (`LINK_REDACTED`) and re-sent as a new version |
| GET      | `/api/workshop/orders/:id/communications`            | Customer communication timeline of an order. Built in AUT-356 phase 6 |

OpenAPI regeneration checklist applies when implemented.

---

## UX Compliance

- Workshop order detail: **An Kunden senden** and **Bestätigung erfassen** in the estimate card of the side column; everything else of a version is in its "⋯" menu.
- Estimate status at each version of that card (sent / approved / declined / expired). The footer names what the order waits for.
- Order detail: **Kommunikation mit dem Kunden** in the side column (absent while empty), for the estimate roles. It lists the estimate emails and the customer decisions, newest first, with German states (AUT-356 phase 6).
- Send dialog: confirm recipient email, validity, legal preview; block send if email missing (with advisor-recorded path visible).
- Overrun banner on order when threshold exceeded; actions **Kunden informiert** and **Send revised estimate**.
- Public `/approve/:token`: mobile-first, `noindex`, confirm step, mandatory legal blocks above primary button.
- Ready-for-pickup: advisor toggle/auto on `COMPLETED` per AUT-357; no marketing content.

---

## Notification architecture

```mermaid
flowchart LR
  subgraph api [core-api]
    M[Workshop mutation]
    O[(NotificationOutbox)]
    M --> O
  end
  subgraph worker [notification worker]
    S[Email adapter]
  end
  O -->|Cloud Tasks| S
  S --> P[Brevo / etc.]
```

- Separate queue from PDF worker (ADR-0007).
- Mutation handlers enqueue only; never call provider APIs directly.
- CI/UAT: no real sends except allowlisted recipients.

---

## Milestones and ticket breakdown

Aligned with [Austria Market Roadmap](https://linear.app/auto-core-platform/project/austria-market-roadmap) Epic 3 tickets.

| Milestone                | Goal                                                 | Linear issues                                                                                                                                   | Blocked by                                                                                  |
| ------------------------ | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| **0 — Spec & ADR**       | This spec + ADR-0025 + PO approval                   | [AUT-353](https://linear.app/auto-core-platform/issue/AUT-353), [AUT-360](https://linear.app/auto-core-platform/issue/AUT-360) (decisions done) | PO checkbox                                                                                 |
| **1 — Estimate PDF**     | `WorkshopEstimateVersion`, KV numbering, branded PDF | [AUT-354](https://linear.app/auto-core-platform/issue/AUT-354)                                                                                  | AUT-353 approval                                                                            |
| **2 — Notification bus** | Outbox + transactional email sender                  | [AUT-356](https://linear.app/auto-core-platform/issue/AUT-356)                                                                                  | AUT-353; [AUT-362](https://linear.app/auto-core-platform/issue/AUT-362) for production send |
| **3 — Approval 355a**    | `EstimateApproval`, advisor-recorded, audit          | [AUT-355](https://linear.app/auto-core-platform/issue/AUT-355)                                                                                  | AUT-353; benefits from AUT-354 model                                                        |
| **4 — Public link 355b** | `/approve/:token`, evidence package                  | [AUT-373](https://linear.app/auto-core-platform/issue/AUT-373)                                                                                  | AUT-355a, AUT-356 (email), security review                                                  |
| **5 — Ready email 357a** | `WORKSHOP_ORDER_READY` email                         | [AUT-357](https://linear.app/auto-core-platform/issue/AUT-357)                                                                                  | AUT-356                                                                                     |
| **6 — SMS 357b**         | E.164, opt-out                                       | [AUT-372](https://linear.app/auto-core-platform/issue/AUT-372)                                                                                  | AUT-357a, [AUT-374](https://linear.app/auto-core-platform/issue/AUT-374) consent spec       |
| **Epic 7**               | Consent ledger, marketing                            | [AUT-374](https://linear.app/auto-core-platform/issue/AUT-374)                                                                                  | Spec first; blocks Epic 5 Pickerl campaigns                                                 |
| **Human**                | Providers/DNS/DPA; GCS retention                     | [AUT-362](https://linear.app/auto-core-platform/issue/AUT-362), [AUT-371](https://linear.app/auto-core-platform/issue/AUT-371)                  | Parallel                                                                                    |

**Release policy:** Nothing in this epic is released or deployed to production customers until PO approval on AUT-353 and legal gates for customer send are cleared.

---

## Testing Plan (when implemented)

### Backend E2E

- RBAC: TECH cannot send/approve.
- Token: GET idempotent, POST consumes, expiry at `valid_until`, re-send invalidates old token.
- Snapshot immutability; 404 or 410 for a stale link (used, expired or superseded), 409 only when the version is no longer `SENT` for another reason.
- Outbox enqueued in same transaction as state change.
- Overrun fields written to audit trail.
- Replay (phase 6): owner or admin only; FAILED rows only; refusal codes `NOT_FOUND`, `NOT_FAILED`, `BODY_PURGED`, `BODY_MISSING`, `LINK_REDACTED`, `STALE_UNSENT`; a second replay is refused; another tenant's row is `NOT_FOUND`; a bad batch (empty, repeated, more than 50, not a UUID) is 400.
- Communication timeline (phase 6): the estimate emails and the decisions, newest first, with no address or typed name in the response; estimate roles only.

### Frontend

- Send dialog validation; public approval flow on mobile viewport.
- Communication timeline (phase 6): German states for a queued, sent, failed or suppressed email and for each decision; empty and error states with retry.
- Invoice finalisation warning when overrun undocumented.

---

## References

- [ADR-0025](../../01-ADR/2026-10-02-customer-communication-and-approvals.md)
- [ADR-0007](../../01-ADR/2026-04-12-async-pdf-pipeline.md), [ADR-0009](../../01-ADR/2026-04-12-sequential-document-numbering.md), [ADR-0014](../../01-ADR/2026-04-27-mechanic-digital-repair-order-tablet-rbac.md), [ADR-0024](../../01-ADR/2026-09-27-legal-entity-document-branding.md)
- [[workshop-order-lifecycle]]
- [[document-branding-and-letterhead]]
- Linear Epic 3: [AUT-353](https://linear.app/auto-core-platform/issue/AUT-353) · [AUT-354](https://linear.app/auto-core-platform/issue/AUT-354) · [AUT-355](https://linear.app/auto-core-platform/issue/AUT-355) · [AUT-356](https://linear.app/auto-core-platform/issue/AUT-356) · [AUT-357](https://linear.app/auto-core-platform/issue/AUT-357) · [AUT-372](https://linear.app/auto-core-platform/issue/AUT-372) · [AUT-373](https://linear.app/auto-core-platform/issue/AUT-373) · [AUT-374](https://linear.app/auto-core-platform/issue/AUT-374)

---

## Linear Tracking

| Field     | Value                                                                                                                                 |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Project   | [Customer Communication & Approvals](https://linear.app/auto-core-platform/project/customer-communication-and-approvals-49b9200f083b) |
| Milestone | 0 — Spec & ADR                                                                                                                        |
| Issues    | AUT-353 (spec), AUT-354, AUT-355, AUT-356, AUT-357, AUT-372, AUT-373; AUT-374 (Epic 7); AUT-360, AUT-362, AUT-371 (human)             |
