---
title: "ADR-0050: SALES Issues Invoices but Does Not Record Payments"
date: "2026-12-14"
status: accepted
deciders: "Engineering Team"
tags:
  - adr
  - finance
  - settlement
  - permissions
---

# ADR-0050: SALES Issues Invoices but Does Not Record Payments

## Status

**Accepted — 2026-12-14** (AUT-1602).

**Amended — 2026-12-20** (AUT-3326), see [Amendment](#amendment-2026-12-20). The amendment wins over the Decision and Consequences below.

## Context

SALES holds `invoice.issue` but neither `invoice.settlement.read` nor `invoice.settlement.record`. Recording a payment (cash/card, fiscal receipt) is a fiscal action.

## Decision

- Recording, reconciling and cancelling settlements stays with OWNER/ADMIN (`SettlementController.*`, `assertSettlementAccess`); SALES gets no new permission.
- Role matrix: SALES issues, OWNER/ADMIN collect, ACCOUNTING reads the payment state.
- The invoice detail shows SALES the hint "Zahlung durch Kassa/Admin" on open (ISSUED/FINALIZED) invoices instead of silently hiding the action.
- Tenant scoping, fiscal lock and business-state checks are unchanged.

## Consequences

Counter sales need an admin for the payment. Revisit if a dedicated cashier role is introduced (AUT-1600).

## Amendment 2026-12-20

A customer at the counter wants to pay and the service advisor could not take the money (AUT-3326). Decision:

- An admin can grant a SALES member the right to collect (`tenant_members.can_collect_payment`, default off). Without it the decision above stands.
- A granted member gets `invoice.settlement.read` and `invoice.settlement.record`: cash and card only, within tenant and assigned site.
- Reversals, bank transfers, reconciliation and credit payouts stay with OWNER/ADMIN. TECH cannot be granted the right.
- The payment records who collected it, and the audit log records each grant and revocation.
