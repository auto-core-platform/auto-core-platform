---
title: "Customer advertising block and privacy objection (AUT-4333)"
date: "2026-12-24"
module: "Platform"
status: implemented
status-note: "amends customer-consent-and-contact-preferences.md"
tags: [feature-spec, privacy, customer]
---

# Customer advertising block and privacy objection (AUT-4333)

Amends [customer consent and contact preferences](customer-consent-and-contact-preferences.md).

## The two blocks

Both live on the customer (`custom_fields`), apply to every legal entity of the tenant and block marketing purposes only.
Order and invoice messages are not affected.

| Block | Flag | Set by | Removed by | Removal needs |
| --- | --- | --- | --- | --- |
| Advertising block | `mail_stop` | import, or staff with `customer.consent.record` | `customer.consent.record` (owner, admin, sales) | a reason **or** a new proven consent |
| Privacy objection (Art. 21 GDPR) | `privacy_objection` | import | `customer.privacy_objection.lift` (owner, admin) | a new proven consent **and** a reason |

A *new proven consent* is a `GRANTED` marketing ledger entry with basis `CONSENT`, wording and version, recorded after
the block was set and not given on an earlier day (a paper signature recorded late does not count), and still the newest
entry of its legal entity, purpose and channel. A block without a date (older import) counts from the creation of the
customer. Soft opt-in does not qualify.

## Behaviour

- Origin is `IMPORT` or `PERSON` (with name). The date is kept from now on; older imports show "date unknown".
- A new consent never removes a block. The app says the block still applies and offers the removal.
- The reminder follows the consent dialog and a paper signature with ticked consents. A signature that arrives later
  from tablet or link shows as "new consent on file" on the block card.
- A customer merge keeps a block of either record.
- A later import that carries the flag again sets it again; an import never removes it.
- Removing the advertising block restores whatever the consent ledger says, including consents from before the block.
- Every set and removal is audited (flags, actor, consent id). The free-text reason stays on the customer record, so GDPR
  erasure removes it; the audit entry only shows that a reason was given.
- Customer list filter "advertising blocked" (`advertising_blocked=true`): either flag.

## Scenarios

- **WHEN** an imported customer with `mail_stop` is opened, **THEN** the page shows the block, origin and date if known.
- **WHEN** staff set the block, **THEN** marketing is blocked and order and invoice messages stay allowed.
- **WHEN** a removal has no reason and no new consent, **THEN** it is refused.
- **WHEN** a consent is recorded for a blocked customer, **THEN** the block stays and removal is offered.
- **WHEN** a sales member tries to lift a privacy objection, **THEN** it is refused (403).

Tests: `apps/core-api/test/customer-advertising-block.e2e-spec.ts`, `apps/core-web/e2e/customer-advertising-block.spec.ts`.
