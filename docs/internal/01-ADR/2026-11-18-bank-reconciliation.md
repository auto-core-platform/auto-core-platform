---
title: "ADR-0040: Bank Reconciliation for ACP Invoices"
date: "2026-11-18"
status: accepted
deciders: "Product Owner (Dejan Dosenovic)"
linear-issue: "https://linear.app/auto-core-platform/issue/AUT-1001"
tags: [adr, finance, invoices, bank-reconciliation]
---

# ADR-0040: Bank Reconciliation for ACP Invoices

## Status

**Accepted (2026-11-18).** Dejan Dosenovic confirmed the V1 scope for [AUT-1001](https://linear.app/auto-core-platform/issue/AUT-1001).

> yes, this captures the v1 scope. write the docs-only ADR for AUT-1001.

The release gates below still apply. This decision establishes the contract for BR-1 through BR-3.

## Context

Workshops issue invoices in ACP and receive transfers in their bank accounts. Staff need to see which invoices a transfer paid and what balance remains. Accounting owns the books, refunds, and migrated open items. [ADR-0023](2026-09-20-legal-invoicing-and-accounting-export.md) governs the existing invoice and credit-note export. [ADR-0031](2026-10-19-incadea-migration-hard-cutover.md) governs legacy balances.

## Decision

### Access and ownership

Dejan confirmed the Finance Settings decision on 2026-11-18.

> yes, keep bank reconciliation off by default, with an audited switch in Finance Settings that only tenant owners and admin can change.

He then added switch access for accountants with tenant-wide reconciliation access.

> yes, only accountants with tenant-wide reconciliation access can change the switch. accountants assigned to specific legal entities can reconcile only for those entities.

- `FinanceSettings.bank_reconciliation_enabled` defaults to `false`. Owners and Admins can change it. Accountants need both tenant-wide reconciliation access and an explicit grant to change the switch. Record the actor, time, and old and new values. The session exposes effective access, and the API enforces it on every request. With the flag off, reconciliation endpoints return 404 and the page, navigation, and Cmd+K actions are unavailable. MCP access to the switch is read-only.
- Owners, Admins, and accountants with reconciliation access can import, review, confirm, undo, dismiss, restore, handle follow-up, and export within their authorized scope. An accountant assigned to specific legal entities can act only for those entities. The same scope applies to bank account setup, search, export history, and re-downloads. Derive scope from authenticated membership and grants. Verify tenant and legal entity ownership at lookup and again when committing changes.
- The current tenant roles have no `ACCOUNTANT` role. BR-1 must provide a reviewed permission model for accountant access before enabling it. Define separate permissions for changing the tenant switch and operating reconciliation, with an explicit tenant-wide or legal-entity scope for operational access. Follow the operation-based design in [ADR-0034](2026-11-02-custom-tenant-roles.md), which is currently proposed. Accountant authorization requires an active membership and an enforceable grant. A legal-entity grant alone cannot authorize a tenant-wide settings write, and the settings grant applies only to this switch.
- Register each receiving bank account under one legal entity in the tenant. Derive statement ownership from the normalized receiving IBAN. Block unknown accounts and files that would resolve to more than one legal entity. A transfer can settle only invoices issued by the legal entity that received it.

### Statement import

- Support the single `camt.053` XML version the pilot bank exports. Verify the exact namespace and bank transaction identifiers before BR-1 implements the parser. Use a synthetic fixture that represents that version and the bank's statement structure.
- **Character sets (AUT-2928).** The import decodes the file as its XML declaration says: UTF-8 (default, also US-ASCII), ISO-8859-1, ISO-8859-15, Windows-1252. Any other character set, or bytes that are not valid UTF-8 in a UTF-8 file, is refused with `BANK_STATEMENT_UNSUPPORTED_ENCODING` and nothing is stored.
- Import booked credits into the review queue. Debit entries do not become allocatable transfers. Retain the booking date, credit amount and currency, bank transaction reference, and necessary remitter and reference data. Flag non-EUR credits for accounting review. Only EUR credits can be allocated to EUR invoices in V1.
- Deduplicate exact file re-uploads and overlapping statements. Keep a file fingerprint and enforce transaction identity using the stable bank transaction reference scoped to the tenant and receiving account. If the parser cannot establish stable identity for a credit, reject the import with an actionable validation error. Importing and viewing suggestions have no effect on invoices or payments.
- Discard the uploaded XML after processing. Retain normalized transaction data, an import summary, and the file fingerprint. Store only a keyed remitter IBAN fingerprint and its last four characters. The full receiving IBAN remains in bank account setup. Keep remitter names and fingerprint matching inside ACP.

### Suggestions and Decision Adapter

- Candidates are issued or finalized ACP invoices (see [Amendment (2026-12-01)](#amendment-2026-12-01--finalized-invoices-are-matchable)) with positive outstanding balances in the transfer's tenant and legal entity, in EUR, and visible to the current user. Legacy open items, drafts, and invoices with no outstanding balance are ineligible. Searching and manually entering one or several allocation amounts works with or without suggestions.
- Rules rank complete proposed splits using verifiable evidence. Give explicit invoice references the strongest weight, give exact coverage of the outstanding balance and a previously confirmed remitter fingerprint supporting weight, and give name similarity weak weight. A prior IBAN match applies only to the same customer and legal entity and comes from an allocation that is still confirmed. Show the evidence for each split, including the invoice references found, amounts applied, balances remaining, and any unallocated transfer amount. Amount alone is weak even if it matches exactly one invoice. Name alone leaves the allocation unresolved.
- Treat one explicit, unambiguous reference with no conflicting evidence as clear. Apply up to that invoice's outstanding balance in the suggestion, including for a partial payment or an overpayment. Multiple explicit references are clear when they identify a unique split that covers the referenced outstanding balances and there is no conflicting evidence. Automatically call the model when the rules find no clear split or multiple plausible splits.
- Extend the existing [Decision Adapter](../02-Feature-Specs/Platform/decision-adapter.md) with a bank reconciliation use case and structured output for proposing and ranking complete splits. Reuse its provider boundary, timeouts, tracing, fallback, and evaluation harness. The current single-choice contract is suitable for the existing use cases. Bank reconciliation needs structured invoice references and amounts for each ranked split.
- Send only transfer amount and currency, redacted remittance text, and eligible invoice references and outstanding balances. Redact names, contact details, IBANs, and unrelated personal information before the call while preserving the invoice references needed for matching. Treat remittance text as untrusted input. Validate the model output against the eligible invoices and current balances and derive displayed evidence inside ACP. Use only validated suggestions. Rule-based suggestions and manual entry remain available when the provider is disabled, unavailable, times out, or returns invalid output.

### Confirmation, balance, and undo

- Support one transfer covering one invoice, several transfers against the same invoice, and one transfer split across several invoices. Staff review the invoice and amount on each line and explicitly confirm the split. Commit the split atomically. Each confirmed line creates a `BANK_TRANSFER` payment linked to the source transaction. Use `SETTLED` for a confirmed bank allocation. `SETTLED_EXTERNAL` retains its meaning for cash-register settlement with an external receipt. Once RKSV review clears the bank-transfer path, it generates no fiscal receipt.
- `SETTLED` records completion of a payment. Classify a payment as RKSV-signed only when it is a fiscal cash/card payment with a linked receipt whose state is `SIGNED`. Use the payment method and receipt evidence when selecting fiscal payments for display, reports, exports, and reversals. A settled bank-transfer allocation has no fiscal receipt, and undo uses the bank allocation inverse. BR-2 must verify that the bank payment appears in invoice payment history and is excluded from RKSV-signed results.
- Calculate outstanding balance from the issued invoice gross amount, less finalized credit notes and active settled payments, floored at zero. Keep the signed difference for follow-up. A partial allocation leaves the invoice in its open status (`ISSUED` or `FINALIZED`). An allocation moves it to `PAID` when the balance reaches zero. Prevent over-collection through competing settlement paths and recheck pending fiscal settlement before confirming. [AUT-916](https://linear.app/auto-core-platform/issue/AUT-916) guards the existing cash/card path against collecting gross after a finalized credit note. The bank path uses the net outstanding balance.
- Recheck versions, permissions, ownership, and all amounts in the same transaction as confirmation. A split can consume at most the transfer's unallocated amount, and each line can consume at most its invoice's outstanding balance. Stale or conflicting requests change nothing. Retrying a confirmed request cannot create duplicate allocations. Record the confirming user and time, whether the split came from rules, the model, or manual entry, and the verified evidence shown at confirmation.
- Undo one allocation through a version-checked server inverse per [ADR-0036 R3](2026-11-02-frontend-interaction-rules.md#r3-undo-only-a-committed-safely-reversible-operation). Keep the original payment and reversal history. Recalculate the invoice balance and release the reversed amount without changing the other allocations. Reopen a paid invoice in the open status it had before the allocation when it has a positive outstanding balance again. Staff handle a returned transfer by recording the return reason and manually reversing its affected allocations. Once marked returned, the transfer is ineligible for further allocations. Import, navigation, and suggestion generation never book or reverse a payment.
- Leave overpayments unallocated on the bank transaction. If a finalized credit note later reduces the amount owed below what was already applied, preserve the original allocation and flag the excess. Keep unresolved items visible in the accounting follow-up filter after export. Staff can mark an item handled in accounting with a required note and an audit entry. That action changes follow-up status only. Staff can also dismiss a credit unrelated to invoices with a reason and restore it, with both actions recorded.

### Accounting handoff and retention

- Provide a separate incremental reconciliation CSV and immutable export history per legal entity. Each newly generated batch contains allocations and reversals since the previous batch for that entity. Record batch membership and mark entries exported atomically so retries and concurrent exports cannot omit or duplicate entries. Include stable batch and allocation identifiers, the bank transaction reference, invoice number, amount and currency, and the related transfer's remaining unallocated amount. Reversals identify the originally exported allocation and carry the amount reversed. An allocation undone before its first export is omitted with its reversal. Re-download returns the exact previous batch with its original identifier and bytes. Record the actor and export time.
- **CSV format (AUT-2597).** One UTF-8 file with BOM, `;`, CRLF, decimal comma, dates `TT.MM.JJJJ`, times in Vienna time (`TT.MM.JJJJ HH:MM`). Readable German columns first (Art `Zuordnung`/`Storno`, Rechnung, Kunde, Betrag, Währung, Verwendungszweck, Bankreferenz, Rest der Überweisung, Zeitpunkt, Buchungsdatum), then the technical IDs (Batch-ID, Zuordnungs-ID, Storno zu Zuordnungs-ID, Storno zu Batch-ID) for linking a reversal to its allocation. File name `Bankabgleich_<Firma>_<JJJJ-MM>_<laufende Nr>.csv`. Formula protection of cells is unchanged. Amounts and row order are unchanged.
- Keep the existing invoice and credit-note export defined by [ADR-0023](2026-09-20-legal-invoicing-and-accounting-export.md) unchanged. The reconciliation CSV communicates what staff confirmed and reversed. Accounting handles posting, refunds, balances outside the eligible ACP invoice set, and the legacy open items owned under ADR-0031.
- Retain confirmed allocations, reversals, and exported batches under the approved accounting retention policy. Use shorter retention for remitter fingerprints and names used for matching. Limit the confirmation audit to the confirmed allocation and verified evidence. Agree the exact periods with accounting and privacy reviewers before launch.

## Amendment (2026-12-01) — FINALIZED invoices are matchable

ACP Accounting decided (decisions 6/7/9, delegated by Dejan) that `FINALIZED` invoices are open items. Sales-order and vehicle-sale invoices end in `FINALIZED`; only workshop invoices are `ISSUED`. Tracked in [AUT-1078](https://linear.app/auto-core-platform/issue/AUT-1078).

- **Candidates.** `FINALIZED` and `ISSUED` invoices with outstanding balance above zero are candidates and can be confirmed. All other rules above (tenant, legal entity, site, EUR, no pending fiscal settlement) are unchanged. Outstanding comes from the shared balance function of [AUT-1074](https://linear.app/auto-core-platform/issue/AUT-1074) (`computeInvoiceBalance`).
- **Open status is kept.** A partial allocation never changes the open status: a `FINALIZED` invoice stays `FINALIZED`, an `ISSUED` invoice stays `ISSUED`. There is no `FINALIZED` → `ISSUED` transition.
- **Full payment.** An allocation that brings outstanding to zero moves either open status to `PAID`.
- **Undo.** Each bank allocation records the invoice status before it (`payments.bank_reopen_status`). Undo with a positive outstanding balance restores that status, so a paid `FINALIZED` invoice returns to `FINALIZED`. Allocations confirmed before this amendment have no recorded status and restore `ISSUED`, the only status they could settle.
- **Reports.** Reports that select `FINALIZED` invoices as final must also select `PAID`; the vehicle-stock margin report does.
- **Unchanged.** The `bank_reconciliation_enabled` flag, the `ISSUED` flow, and the cash desk (still `ISSUED` only; `FINALIZED` at the cash desk needs its own decision).

## Release gates and follow-through

1. The ACP Legal Researcher must clear the proposed no-fiscal-receipt treatment under RKSV before enabling bank-transfer settlement. Confirm the pilot bank's exact XML version and transaction reference behavior with a synthetic fixture before shipping the importer.
2. Require a bank-specific evaluation on synthetic statements before model use with real data. Cover clear and ambiguous references, partial and multi-invoice splits, wrong-currency and ineligible invoices, and invalid output. Compare validated suggestions against the rules baseline. Use only an approved provider whose terms prohibit training on submitted data and whose retention meets ACP's requirements. The existing Jev evaluation and [provider review](https://linear.app/auto-core-platform/issue/AUT-395) do not by themselves approve this use case. Keep rules and manual allocation usable while model access is gated.
3. [BR-1](https://linear.app/auto-core-platform/issue/AUT-1002) implements account ownership, permissions, the tenant switch, and import. [BR-2](https://linear.app/auto-core-platform/issue/AUT-1003) implements suggestions, settlement, undo, follow-up, and reconciliation export. [BR-3](https://linear.app/auto-core-platform/issue/AUT-1004) implements the review and accounting workflows, including keyboard confirmation for the reviewed split. This ADR supersedes the initial owner-only switch and single-invoice assumptions in those tickets.

The implementation must prove tenant and legal-entity isolation, duplicate-import protection, atomic allocation and undo, and export replay. A human confirmation is required for every allocation. Use synthetic fixtures and refer to the pilot deployment as the pilot customer.

## Amendment (2026-12-14) — Role `ACCOUNTING` runs the reconciliation

Decision recorded in [AUT-1328](https://linear.app/auto-core-platform/issue/AUT-1328): the role `ACCOUNTING`, which did not exist when this ADR was written, is the accountant the ADR names. It gets `bank_reconciliation.read`, `.import` and `.manage`, so accounting can import, review, confirm, ignore and undo without tenant-admin rights.

- **One role set.** `ADMINS_ACCOUNTING` in the operation table, the service check (`assertBankReconciliationRole`) and `loadBankAccess` (`BANK_RECONCILIATION_ROLES`) use the same roles `OWNER`, `ADMIN`, `ACCOUNTING`. Menu, page and API agree.
- **Scope.** The role `ACCOUNTING` has tenant-wide operating scope, like admins, including import for every receiving account. This replaces the grant and legal-entity model above until custom roles (ADR-0034) exist. Every query stays bound to `tenant_id`; the site checks in `loadBankAccess` apply to suggestions, candidates, confirm and undo.
- **Settings switch.** Who may switch the reconciliation on in the finance settings is unchanged.
- **No access.** With the flag on and without `bank_reconciliation.read`, the route shows the no-access state instead of "page not found". With the flag off it stays "page not found".

## Amendment (2026-12-20) — Debits settle incoming bills

[AUT-2914](https://linear.app/auto-core-platform/issue/AUT-2914): the V1 rule "debit entries do not become allocatable transfers" is lifted for payments to suppliers. Credits and their rules above are unchanged.

- **Which debits.** EUR debits with a positive amount. On import a debit joins the open list (`UNMATCHED`) only when at least one open incoming bill is a suggestion for it. Every other debit (fees, rent) stays `IGNORED` as before and does not disturb the open list.
- **Candidates.** Incoming bills (`PurchaseInvoice`) of the same tenant in status `POSTED` with an open amount, plus `PAID` bills that hold a payment recorded by hand which no debit has claimed. Bills carry no legal entity or site: the debit is bound to its legal entity and the user's reconciliation access, every query is bound to `tenant_id`.
- **Evidence.** The bill number or the supplier's own invoice number in the reference is the strongest evidence. The supplier IBAN (keyed fingerprint, same secret and tenant binding as for credits) and the supplier name support it. Amount alone never suggests a bill: a name together with the open amount, the IBAN, or a reference is required.
- **Amount and Skonto.** One debit settles exactly one bill with the debited amount, never more than the open amount. When the debit equals the open amount less the Skonto of the bill (rate and last day as saved on the bill, booking day counts, no earlier payment) the Skonto is booked as the discount of the same payment. Otherwise a part payment is booked without Skonto.
- **Confirm.** A human confirms every debit, with the bank's version check like credits. Confirming books a payment on the bill with the booking day of the bank as payment date, links it to the debit and moves the bill to `PAID` when nothing is open. The debit becomes `MATCHED`.
- **Link instead of double booking.** When the bill already holds an active payment of exactly the debited amount that no debit has claimed, confirming links that payment and books nothing.
- **Undo.** A payment booked by the confirmation is cancelled (history kept) and a `PAID` bill returns to `POSTED`; a linked payment is only unlinked and stays as recorded. The debit returns to `UNMATCHED`. Same version check, period lock and audit entry as for credits.
- **Not part of it.** No export rows for debits (the reconciliation CSV stays credit based), no split of one debit over several bills.


### Amendment 2026-12-20 (review): ignoring and restoring debits

An open debit can leave Offen without booking a bill payment: `ignore` accepts an `UNMATCHED` debit that has no active bill payment, with a reason like a credit. `undo` on an `IGNORED` debit (no allocation id) restores it to `UNMATCHED`. The Ignoriert tab shows reason, user and time for debits ignored by a person; debits skipped on import carry no ignore event and keep the note without undo.

## Amendment (2026-12-20) — A small rest can be written off with the confirmation

[AUT-2915](https://linear.app/auto-core-platform/issue/AUT-2915): a customer deducts Skonto or a few cents stay open. The person who confirms can write that rest off in the same step; "keep the rest open" stays preselected.

- **What it is.** A price reduction. The VAT drops in the month of the payment, no document goes to the customer, and ACP keeps an `InvoiceWriteOff` entry with person, booking day, reason and the frozen VAT split. A receipt can be printed on request.
- **When.** Only when the transfer is fully used and one invoice keeps a rest within the limit: small amount (default 5 EUR) or Skonto (default 3 % of the gross). Both limits are finance settings. Higher rests need a credit note.
- **VAT.** Split over the still invoiced gross per rate, rounding rest on the largest amount. Margin scheme: the VAT contained in the rest, never above the margin VAT that price reductions (AUT-2947) have not already taken back; a later price reduction counts the write-off the same way. Invoices without frozen VAT facts cannot be written off.
- **Printed receipt.** For a margin-scheme invoice it shows the gross amount and the country's margin-scheme note only: no net, no VAT and no input VAT sentence, so the dealer's margin is not disclosed.
- **Balance.** A standing write-off counts as settled for the open amount. It is never money to refund.
- **Undo and export.** Undo of the allocation reverses the write-off. The accounting export books it like a credit on its booking day; an undone one also gets a counter booking on the day of the undo, exported before the undo or not (AUT-4612). Booked and undone on the same day and never exported, both are left out. A full credit note is refused while a write-off stands.
- **Not part of it.** The revenue report does not yet subtract write-offs.

## Amendment (2026-12-23) — Statement balances

[AUT-2926](https://linear.app/auto-core-platform/issue/AUT-2926): an import stores the booked opening (`OPBD`, else `PRCD`) and closing (`CLBD`) balance of the file and the difference `closing - (opening + entries)`. A difference or a break between statements is shown with its amount and never blocks the import.

- Only EUR balances. Interim balances (`SubTp` `INTM`) are ignored. A file that holds only some pages of a paginated statement has no difference check.
- A break is computed when reading, in one query per page, the same way for header and history: opening balance against the closing balance of the import of the same account that ends latest before it starts. There is no break when another import already covers the days before the start. The closing balance of an import ending on the start day is accepted too, but never reported as a break: it can be part of the same statement. A later upload of the missing statement clears it.
- Files without balances, and imports from before this change, are not checked.

### Amendment 2026-12-23: bulk confirmation of unambiguous matches

[AUT-2924](https://linear.app/auto-core-platform/issue/AUT-2924): staff can confirm several unambiguous payments in one step. A match is unambiguous when the reference names the invoice, the amount is exactly its open amount, no other invoice matches both or scores as high (the tie rule of AUT-2917), no other open payment claims the invoice and no hand-recorded transfer of that amount waits on it. The overview shows every payment beside its invoice and nothing is booked before the user confirms it. Each payment is confirmed on its own (source `RULES`), so one refusal does not stop the others, and the booked ones can be undone together.

## Amendment (2026-12-23) — Signed amounts and manual transfers in the reconciliation CSV

[AUT-2930](https://linear.app/auto-core-platform/issue/AUT-2930): the column Betrag must add up to the active payments. This changes the CSV format of AUT-2597; batches exported earlier stay byte for byte as they were.

- **Reversals are negative.** A `Storno` line carries the amount with a minus sign (`-1658,88`, no apostrophe).
- **Manual transfers.** A transfer recorded by hand on the invoice (AUT-2640) is exported in the same file with Art `Manuell`; Bankreferenz and Rest der Überweisung are empty, Verwendungszweck is its reference, Buchungsdatum its value date. Its reversal is a `Storno` line if it was exported before; reversed before the first export, both are omitted. Transfers recorded before this change are part of the next batch.
- **Exactly once.** A manual transfer exported as `Manuell` and later linked to a statement line is not exported again. It can still be unlinked; an exported `Zuordnung` cannot.
- **Unchanged.** One batch per legal entity, every query bound to `tenant_id` and legal entity. Credit refunds and credit offsets are not part of this file.

## Amendment (2026-12-23) — Credits for open items of the previous system

[AUT-2978](https://linear.app/auto-core-platform/issue/AUT-2978): a customer may pay a debt that exists only in the legacy open items (ADR-0031). ACP books nothing for it; accounting settles it.

- **Hint.** For a whole, open EUR credit whose reference names the document number of an open receivable (current applied snapshot, same tenant and legal entity, remaining amount above zero), the suggestions name that item with customer and remaining amount. Only callers with `legacy_open_item.read` get it.
- **Filing.** One action moves the credit to Ignoriert with the reason "Altposten Vorsystem" and the document number. No `Payment` is written and the legacy document stays unchanged. A `bank_legacy_filings` row records the filing.
- **Undo.** Restoring the credit marks the filing reversed.
- **Export.** The reconciliation CSV carries each filing once as `Altposten Vorsystem`, and an exported filing that was undone once as `Storno` with a negative amount. These lines have no payment in ACP, so the column Betrag adds up to the active payments plus the active filings.
