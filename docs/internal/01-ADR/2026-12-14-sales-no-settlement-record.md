---
title: "ADR-0048: SALES Issues Invoices but Does Not Record Payments"
date: "2026-12-14"
status: accepted
deciders: "Engineering Team"
tags:
  - adr
  - finance
  - settlement
  - permissions
---

# ADR-0048: SALES Issues Invoices but Does Not Record Payments

## Status

**Accepted — 2026-12-14** (AUT-1602).

## Context

SALES holds `invoice.issue` but neither `invoice.settlement.read` nor `invoice.settlement.record`. Recording a payment (cash/card, fiscal receipt) is a fiscal action.

## Decision

- Recording, reconciling and cancelling settlements stays with OWNER/ADMIN (`SettlementController.*`, `assertSettlementAccess`); SALES gets no new permission.
- Role matrix: SALES issues, OWNER/ADMIN collect, ACCOUNTING reads the payment state.
- The invoice detail shows SALES the hint "Zahlung durch Kassa/Admin" on open (ISSUED/FINALIZED) invoices instead of silently hiding the action.
- Tenant scoping, fiscal lock and business-state checks are unchanged.

## Consequences

Counter sales need an admin for the payment. Revisit if a dedicated cashier role is introduced (AUT-1600).
