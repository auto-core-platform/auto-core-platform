---
title: "ADR-0047: Credit-Note Writes Are Open to ACCOUNTING"
date: "2026-12-14"
status: accepted
deciders: "Engineering Team"
tags:
  - adr
  - finance
  - credit-notes
  - permissions
---

# ADR-0047: Credit-Note Writes Are Open to ACCOUNTING

## Status

**Accepted — 2026-12-14** (AUT-1352).

## Context

Creating, editing, finalizing, voiding and generating the PDF of a credit note were limited to OWNER/ADMIN. In a dealership the accounting role issues correction documents, so it had to be made admin (too many rights) or ask an admin. ACCOUNTING already reads credit notes (AUT-1339) and records settlements.

## Decision

- `credit_note.create`, `credit_note.edit`, `credit_note.finalize`, `credit_note.void` and `credit_note.pdf.generate` admit OWNER, ADMIN and ACCOUNTING.
- SALES keeps read-only access; TECH and DEMO stay locked out.
- The service-level gate (`assertCreditNoteWriteRole`) mirrors the operation table; the site check (`assertSiteReadAccess`), tenant scoping, fiscal lock and business-state checks are unchanged.
- No four-eyes step on finalize for now; the agent-policy floor still blocks agent-initiated finalize.
- Out of scope: bank reconciliation and export roles (AUT-1328), decided separately.

## Consequences

The web UI follows via the generated permission fixtures (`canManageCreditNotes`). Role-matrix tests cover the service gate, the accounting write guard and the UI predicate.

## Addendum — 2026-12-23 (AUT-2952)

Product decision: SALES may **request** a credit note (`credit_note.request`: OWNER, ADMIN, SALES). A request is no document: no number, no effect on open items. Turning it into a draft or rejecting it needs `credit_note.create`, so the write roles above are unchanged.
