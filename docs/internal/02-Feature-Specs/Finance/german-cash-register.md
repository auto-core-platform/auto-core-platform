---
title: "German Cash Register in ACP With a Cloud TSE"
date: "2026-12-24"
module: Finance
status: accepted
status-note: "accepted by the Product Owner, 2026-12-25; tax adviser review open (AUT-4493); slice 1 implemented (AUT-4488), slice 2 adapter implemented with recorded answers (AUT-4492), slice 3 payments implemented (AUT-4489), slice 4 cash movements and refunds implemented (AUT-4490); setup and end of use from ACP implemented (AUT-4687); slice 5 count and daily closing implemented (AUT-4491); slice 6 export and archive implemented (AUT-4495)"
linear-project: ""
linear-milestone: ""
tags: [feature-spec, finance, cash-register, germany]
---

# German Cash Register in ACP With a Cloud TSE

## Summary

ACP is the cash register of a German site. Cash and card payments are recorded in ACP, signed by a cloud TSE (fiskaly SIGN DE V2) and closed every day. No register device and no second register product. Decision, law and open expert questions: [ADR-0057](../../01-ADR/2026-12-24-german-cash-register.md). Austria uses the same register with other signing rules: [Austrian spec](austrian-cash-register.md). Status: accepted on 2026-12-25 before the review by a tax adviser; slice 1, the slice 2 adapter and slices 3 to 6 are implemented.

## User Stories

- As a service advisor or parts seller, I take the payment of one or several invoices in one step and hand over a receipt.
- As a cashier, I see how much cash must be in the till, count it and close the day.
- As a cashier, I keep working when the TSE is not reachable.
- As accounting, I get every register movement once in the export.
- As an owner, I can give a tax auditor the export for any period.

## Terms

| Term | Meaning |
|---|---|
| Register | A till with its own cash and its own closing, for example "Werkstatt" |
| TSS | The provider's security unit; one per site |
| Client | The register as known to the TSS; its serial number is printed on receipts |
| Movement | One signed register entry: payment, refund or cash movement |
| Closing | Daily closing with a consecutive number per register |

## Slices

| Slice | Content | Needs |
|---|---|---|
| 1 | Mode, registers, data model, setup screen | – |
| 2 | SIGN DE adapter with recorded answers, then the test environment | – |
| 3 | Take a payment for one or several invoices, receipt, failure handling | 1, 2 |
| 4 | Cash movements, refunds, payment of old-system invoices | 3 |
| 5 | Count and daily closing | 3 |
| 6 | DSFinV-K and TSE export, archive, reporting data | 5 |
| 7 | Accounting export of the register | 5 |
| 8 | Deposits | 3, AUT-4444 |

Before the first cutover of a real site where ACP is the register, these slices are finished: in Germany 1 to 7; in Austria 1, the shared part of 3, 4, 5 and 7, together with AT 1 to AT 3.

## Who May Do What

Applies to Austria too (AUT-4575). The columns are the tenant roles; "Sales" also holds service and parts.

| Action | Owner, admin | Accounting | Sales, service, parts |
| -- | -- | -- | -- |
| Take a payment, print the receipt again | yes | yes | yes |
| Small expense, other money in | yes | yes | up to the limit |
| Bank deposit, change money, transfer | yes | yes | yes |
| Pay out a customer credit | yes | yes | no |
| Count the safe, bring cash from the safe to the bank (AUT-4922) | yes | yes | no |
| Correct a payment | yes | yes | only the own one, on the same day, before the closing |
| Count and close the day | yes | yes | yes; a difference above the limit needs a second person from the first two columns |
| Private movement | yes | no | no |
| Set up a register, change limits | yes | no | no |

- Each register has a list of users who may use it. Empty means: all users of the site with the right role. A list that is not empty applies to every role, also to owners. A listed user who loses eligibility (deactivated, other role, no longer at the site) stays on the list, marked as such, until removed; emptying the list needs an explicit confirmation.
- Limits per company (legal entity): small expense (default 100.00) and count difference (default 10.00). Exactly the limit needs no second person.
- Above a limit ACP does not only refuse: another allowed person confirms in their own session. Both names are stored. Nobody confirms their own request.
- Every action is its own operation in the permission table. Technicians, the demo user and agents have none of them.
- "Same day" is the calendar day in the time zone of the register's country.

Each action asks `POST /sites/{siteId}/cash-registers/{registerId}/clearances/{action}` or the service behind it. The answer is "allowed", a refusal, or an `approvalId` that waits in `.../approvals` for the second person (newest first, 50 per page, `cursor`). The slices that book money (3 to 5) call this before they book; they must also bind the confirmed approval to their movement or closing and use it only once.

## Slice 1: Mode and Data Model

- `RksvMode` gets the value `REQUIRED_ACP_TSE`. Germany only; `REQUIRED_ACP_RKSV` is Austria only. A wrong pair is refused when saving: `422 FISCAL_MODE_NOT_AVAILABLE_FOR_COUNTRY`.
- `OFF` and `UNKNOWN` refuse every register payment, as today.
- The new tables are built for both countries: `cash_registers` and `cash_movements` have a country, and the provider ids are not limited to a TSS. The existing `FiscalRegister` and `FiscalReceipt` stay unchanged until the Austrian slices replace them.

| New table | Content |
|---|---|
| `cash_registers` | site, legal entity, name, serial number (unique, in Austria unique per legal entity; in Germany at most 70 characters, no `/` or `_`), provider ids of TSS and client, environment (`TEST`, `LIVE`), state, reference to the stored secret, dates of start and end of use |
| `cash_movements` | register, consecutive number, signing state, user, start and end time, reason, idempotency key (unique per tenant), request hash, frozen request and answer, TSE data, closing, `corrects_movement_id`; for late entries also original time and number of the paper receipt |
| `cash_movement_lines` | movement, business case, VAT key, signed amount, reference to invoice, credit note or deposit; for an old-system document instead its number, date and customer |
| `cash_movement_tenders` | movement, `CASH` or `CARD`, signed amount |
| `cash_closings` | register, consecutive number, period, opening cash, expected cash, counted cash, difference with note, totals, user, export state |
| `register_outages` | register, kind (`TSE`, `ACP`, `PRINTER`), start, end, reason |

- In every movement the sum of the lines equals the sum of the tenders.
- `payments` gets the nullable column `cash_movement_id`. There is one payment row per invoice **and** payment kind, because `Payment.method` has one value. Its idempotency key is the key of the movement plus a running number. Cash is assigned first, to the invoices in the order shown.
- As soon as a movement has left `DRAFT` (also into `CANCELLED` or `NOT_REQUIRED`), amounts, times, references and request of it never change, and no row is deleted. Only the signing state (along the table in slice 3), the answer, the closing number, the export state and one late TSE answer are filled in. Austria: a request rejected by the provider may get a second version, see the [Austrian spec](austrian-cash-register.md).
- Every table has `tenant_id` and the site.
- **After a restore of the database** a movement number that was already signed must not be used again. A register that signed anything after the restore point is therefore taken out of use at the provider and replaced by a new register with a new serial number.
  How the lost movements get back is described under [After a Database Restore](#after-a-database-restore).
- Setting the mode asks how the company is taxed. For a company taxed on payments received (§ 20 UStG) the mode is refused with a clear message.

## Slice 2: SIGN DE Adapter

Contract: [SIGN DE 2.2.3](https://workspace.fiskaly.com/specs/sign-de-v2.json), base URL `https://kassensichv-middleware.fiskaly.com`.

- Port operations: set up TSS and client, start, finish and cancel a transaction, read a transaction, request and fetch a TSE export.
- Every call that changes a transaction carries `tx_revision`: 1 for the start, 2 for the end.
- The transaction id is a UUID created and stored by ACP **before** the first call. The same request can be repeated safely. After a lost answer ACP reads the transaction by its id first.
- Time limit for signing 5 seconds, for the TSS setup at least 30 seconds.
- Key, secret and admin PIN are stored as secrets on the server, never in the browser, a log or the database in plain text.
- Automated tests use recorded, synthetic answers. No live call in CI. `LIVE` needs its own switch.
- The answer's environment must match the register. ACP checks it when the register is set up and in the answer to the **start**, before money is taken. On a mismatch the payment dialog is refused.
- If the end call is rejected (4xx) or answers with the wrong environment, the movement becomes `UNSIGNED_TSE_FAILURE` with the error text, and an admin is alerted.
- A `TEST` register works only in a non-production ACP environment or in a tenant marked as test tenant. Elsewhere a payment on it is refused: `422 FISCAL_REGISTER_NOT_LIVE`.
- ACP warns an owner when the certificate of a TSS ends within 90 days or is no longer valid.

Implemented (AUT-4492), server only and without a screen: the port `GermanTseProvider` and the adapter in `apps/core-api/src/cash-register/germany/`. Checked against the real test environment on 2026-12-30, from the setup to the closing and both auditor files. The recorded answers now behave like the real ones in these points:

- A cancelled transaction needs a process type as well. ACP sends an empty `ABORT` receipt, which the TSE stores as `AVBelegabbruch`. Without it the provider answers `409 E_TX_NO_TYPE_DEFINED` and the transaction stays open.
- The answer to a `PUT` carries the signature counter as a number, the answer to a `GET` as text. ACP accepts both.
- The admin logout needs a JSON body (`{}`).
- In a DSFinV-K closing `references` is left out when a movement has no document. The provider refuses an empty list, and with it the whole closing.

- Switches: `FISKALY_SIGN_DE_ENABLED=true` for any call, and additionally `FISKALY_SIGN_DE_LIVE_ENABLED=true` for a `LIVE` register. Both are off by default.
- API key and secret come from `FISKALY_CREDENTIALS_JSON` by the register's secret ref. The caller passes the admin PIN and must store the PUK that the setup hands out, both as secrets.
- The caller chooses and stores every id before the first call.

| Business case | `receipt_type` | VAT field of the TSE | VAT key of the export | Payment kind |
|---|---|---|---|---|
| Payment of an invoice, also of an old-system invoice | `RECEIPT` | `NULL` (0 %) = amount | 5 | `CASH`, `NON_CASH` or both |
| Refund on a credit note, also for an old-system invoice | `RECEIPT` | `NULL`, negative | 5 | as paid out |
| Bank deposit, change money, private movement, other money in, count difference | `RECEIPT` | `NULL` | 5 | `CASH` |
| Small expense | `RECEIPT` | rate of the voucher, negative | rate of the voucher | `CASH` |
| Abandoned before the end | `ABORT` without amounts, state `CANCELLED` | – | – | – |

Setup and end of use (AUT-4687), `germany/german-register.service.ts`:

- "Einrichten" creates one TSS per site (`german_tse_units`) and one client per register. Every id, the admin PIN and the PUK (encrypted) are stored before the call that needs them; a repeat goes on at the same step.
- The keys are read from `FISKALY_CREDENTIALS_JSON` under `sign-de:<TEST|LIVE>:<legal entity id>`; the entry names the tenant.
- A register leaves use only without `DRAFT`, `PENDING` or unclosed movements. An unsigned movement that is part of a closing does not block, because it is never signed later.
- With the last register of the unit, ACP stores the TSE export (with checksum) in the unit and then disables the TSS.

## Slice 3: Take a Payment

1. The user opens "Kassieren" for one or more open invoices of one customer. Workshop, parts and vehicle invoices can be mixed. ACP stores a movement as `DRAFT` with its start time and starts the TSE transaction (`ACTIVE`, revision 1, still without content). The law asks for the start of the recording at once, not only at the end.
2. The user confirms the amount and chooses cash, card or both. The amount can be lower than the total; the user then sees which invoice stays open. For cash ACP shows the change.
3. With "Bezahlt" ACP locks the invoices, checks the open balances and stores the lines, tenders and payments as `PENDING`. Only then it finishes the TSE transaction (`FINISHED`, revision 2).
4. With the signature the movement becomes `SIGNED` and the payments `SETTLED`. ACP creates the receipt.

Closing the dialog, or 15 minutes without input, sends `CANCELLED`. If this call fails, the movement still becomes `CANCELLED` in ACP.

The consecutive number is given when the `DRAFT` is created and is never reused. A `CANCELLED` movement keeps its number, belongs to the closing of its period, is exported as `AVBelegabbruch` with 0.00 and is not part of the totals.

A day cannot be closed while a movement of the register is `DRAFT` or `PENDING` **in ACP**. A transaction that is open only at the provider because of a TSE failure does not block the closing; ACP cancels it when the TSE is back.

| Signing state | Meaning | Payment |
|---|---|---|
| `DRAFT` | Dialog open, transaction started | none |
| `PENDING` | Money taken, signature requested | `PENDING` |
| `SIGNED` | Signature stored | `SETTLED` |
| `UNSIGNED_TSE_FAILURE` | TSE failed, final | `SETTLED` |
| `CANCELLED` | Abandoned, no money taken | none |
| `NOT_REQUIRED` | Austria only, final: cash movement that needs no signature | none |

`UNKNOWN` and `SETTLED_EXTERNAL` are not used in this mode. A job completes `PENDING` movements after a crash: it reads the transaction by its id and sets one of the two final states. If the transaction is still `ACTIVE`, the TSE is reachable and no receipt with "TSE ausgefallen" was issued, the job sends the stored end request once more. This completes the same transaction. Otherwise the movement becomes `UNSIGNED_TSE_FAILURE`. An invoice is therefore never left without a decision.

Rules:

- The amount per invoice is at most its open balance. Two users cannot settle the same balance twice.
- `STANDARD` and `MARGIN_SCHEME` invoices are both allowed, because the payment has no VAT. `assertSettlementInvoiceSlice` is opened for `MARGIN_SCHEME` in this mode; for Austria this comes with its own slice.
- The movement refers to every invoice number (`ExterneRechnung`) with date and amount.
- **Cash of EUR 10,000 or more** in one receipt, or for one invoice added over all its payments: a clear warning and a required confirmation that the duties of the money laundering law were checked. This is a reminder, not the check itself.
- **Correction:** a mistake is corrected by a new signed movement with a reason. It refers to the original (`corrects_movement_id`, in the export `BON_STORNO = 1` and a reference of type `Transaktion`), with the same business cases, VAT keys and payment kinds and reversed signs. A correction creates **no** payment rows. The original payments stay `SETTLED` while the correction is `PENDING` and become `REVERSED` with `reversed_at` in the same database transaction that sets the correction to `SIGNED` or `UNSIGNED_TSE_FAILURE`; then the invoices are open again. A correction of a refund makes the customer credit available again. Only a whole movement can be corrected, and only once. A correction itself cannot be corrected; the payment is taken again. The correction belongs to the current open period, also when the original day is closed.
- Agents and MCP tools cannot take, refund or correct register payments (`HUMAN_ONLY`).

### Receipt

Own layout for receipt paper (80 mm) and A4, created by the PDF pipeline. Content after § 6 KassenSichV:

- name and address of the company, date, start and end time
- invoice numbers and amounts; for an invoice payment the text "Zahlung zu Rechnung …, Umsatzsteuer siehe Rechnung"
- payment kinds, amount given and change
- transaction number, signature counter, check value, serial numbers of register and TSE, and the QR code as returned by the provider
- a receipt from the test environment says "TEST – kein gültiger Beleg"

**A receipt is created for every payment.** The user prints it, or offers it electronically with the customer's consent (QR code on the screen or e-mail). If the customer does not take the printed receipt, that is recorded. The step cannot be finished without print or electronic offer. The only exception is "printer not working": it is logged with time and reason, and the register stays in use.

### The TSE Is Not Reachable

- If the start fails, the dialog stays usable. With "Bezahlt" ACP first repeats the start with the same transaction id (revision 1) and then sends the end (revision 2). If the start fails again, the movement becomes `UNSIGNED_TSE_FAILURE`. The start time of the movement stays the time the dialog was opened; the TSE times are printed as the TSE returned them.
- After the time limit at the end ACP asks once for the transaction by its id. If there is still no signature, the movement becomes `UNSIGNED_TSE_FAILURE` and the payment **counts**, because the money has been taken.
- The receipt says "TSE ausgefallen". Date and time come from ACP.
- ACP opens an entry in `register_outages` and closes it with the next successful signature. Everybody at the register sees that the TSE is down.
- When the TSE is back, a transaction that is still `ACTIVE` there is set to `CANCELLED`. The movement keeps its error text for the export.
- If it turns out later that the provider had finished the transaction, its answer is added to the movement once, with the time it was found. The state stays `UNSIGNED_TSE_FAILURE`, because the receipt said so. A closing that was already sent is not changed; the TSE export contains the signature. A payment that was never signed is **not** signed later.

**ACP or the internet is down:** the site writes receipts by hand. Afterwards each one is entered as a "Nacherfassung": a new movement in the **current** open period, signed now with the real TSE times. The original time and the number of the paper receipt are extra fields and appear in the export. The outage is logged with start, end and reason. This is different from the case above, where ACP had recorded the payment in time.

## Slice 4: Cash Movements and Refunds

| Movement | Business case | Required |
|---|---|---|
| Change money put in, cash taken to the bank or safe | `Geldtransit` | Direction, amount |
| Small expense from the till | `Auszahlung` | Purpose, VAT rate, voucher as file |
| Private deposit or withdrawal | `Privateinlage`, `Privatentnahme` | Only for legal forms with a private owner; owner or admin |
| Other money in | `Einzahlung` | Reason; never for an invoice or a sale |
| **Payment of an old-system invoice** | `Forderungsaufloesung` | Old invoice number and date, customer, amount, cash or card |
| Refund to a customer | `Forderungsaufloesung`, negative | Credit note |
| Payout for an old-system invoice | `Forderungsaufloesung`, negative | Number and date of the credit note issued by accounting, old invoice number, customer |

- Expected cash can never fall below 0.00. The server refuses the movement.
- A payout of a customer credit says how it was paid: bank transfer, or register with cash or card. "Register" creates the movement. The payment row stays `CREDIT_REFUND` with a link to the movement; the payment journal shows the payment kind of the movement.
- The first cash put into a new register is a `Geldtransit` movement.
- Moving cash between two registers creates two linked movements.
- Private movements need a company with a private owner (sole trader or partnership). ACP has no field for the legal form, so an owner or admin says it in the cash limits of the company (`privateOwner`, off by default).
- A small expense or other money in above the limit needs a second person (see "Who May Do What"). The confirmed approval is stored on the movement and used once.
- A wrong movement is corrected by a counter entry like a payment. A transfer between two registers is not corrected; the money is moved back instead.

### Destination: Bank, Safe or Register (AUT-4490, added 2026-12-26)

A movement out of the till stores where the money goes, a movement into it where it comes from.

- **Bank:** the money is on its way. The bank side arrives with the bank statement.
- **Safe:** one safe per site with its own balance. Money comes from a till and goes to a till or to the bank. The safe cannot fall below 0.00.
- The safe can be counted. A difference needs a note; the count is stored with the difference.
- `Geldtransit` is used only for movements that touch a till. Safe to bank touches no till: it is a cash book entry without signature, as is a count of the safe.
- Example: Friday 3,000.00 till to safe, Monday 2,800.00 safe to bank. The safe holds 200.00, and the till does not change on Monday.

### Payout of a Customer Credit

- The payout always says how the money was paid back: bank transfer, register cash or register card. This holds for every country, also through the API. Payouts from before this rule show "not recorded".
- ACP shows how the customer paid the invoice. Paying back another way (for example cash for a card payment) needs a reason.
- With an ACP register, "register" creates the signed movement of the chosen register, booked today. Without an ACP register it asks for the receipt number and date of the site's own register. An Austrian ACP register cannot sign a refund before AUT-4499; there only bank transfer is offered.
- A register payout is corrected in the cash book, never reversed on the invoice.

**Old-system invoices** ([ADR-0031](../../01-ADR/2026-10-19-incadea-migration-hard-cutover.md), amendment C). ACP has no invoice for them and creates none.

- They have their own entry in the register, "Alte Rechnung kassieren". One movement can hold several old documents of one customer, but no ACP invoices.
- The movement is signed like the payment of an ACP invoice: amount in the 0 % field, old number and date as `ExterneRechnung`. The receipt, the failure rules, the correction and the cash limit of EUR 10,000 are the same.
- It creates **no** `payments` row and settles nothing in ACP. ACP does not know the open balance; the user checks it in the list from accounting. If the same old number was already paid in ACP, the user sees this and must confirm. A corrected payment does not count.
- The same notice and confirmation apply to a second payout on the same credit note of accounting.
- The payout for an old invoice needs a reason when ACP took the payment and the money now goes back another way.
- Accounting gets it with the accounting export of the closing (slice 7), with old number, date and customer, and clears the receivable there.

## Slice 5: Count and Daily Closing

- Expected cash = opening cash of the period + all cash movements of the open period. It is visible at any time. A new register opens with 0.00.
- Starting the count locks the register for new movements and for paying open drafts. Cancelling the step ends the lock and stores nothing. A count that is left alone frees the register after 15 minutes.
- The user counts by coins and notes or enters the total. The closing is refused when the till changed since the count. A difference needs a note and creates a movement `DifferenzSollIst`. It is the **last movement of the period being closed**.
- The difference movement is signed first, then the closing is written in one transaction. If writing the closing fails, the difference stays in the open period: the next closing counts it as its own difference, with the expected cash from before it, and checks it against the limit. A request that was already stored returns its closing.
- Opening cash of the next period = counted cash of this closing.
- The closing gets the next number of the register, without gaps, and contains totals per payment kind, business case and user, and the number of unsigned movements. `NOT_REQUIRED` does not count as unsigned. It can be printed (A4). Registers of one site close independently.
- After the closing no movement of that period can be added. A day without movements needs no closing.
- If an earlier day with movements is not closed, the first payment, payout or old document of a new day is blocked until it is closed.
- A fiscal lock date cannot be set to a day with movements that are not closed. Registers taken out of use do not count.
- An intermediate report is possible at any time and changes nothing.

### Unfinished Payments (added 2026-12-26)

The closing step lists the unfinished payments of the register. The user cancels their **own** drafts there without waiting 60 minutes. The day closes only when none is left.

### Card Terminal (added 2026-12-25 and 2026-12-26)

- At the closing the user enters the total of the card terminal's daily report. It is required when the period has card payments.
- ACP compares it with the card payments of the period. A difference needs a note. It creates no movement, does not change the expected cash and does not block the closing.
- The difference stays open as one line in "Meine Aufgaben" until a user explains it or corrects the payment kind with exactly that amount.

### Second Person at the Closing (added 2026-12-26)

If the count difference is above the limit and the user may not decide it alone, the closing goes through with the state "zweite Person offen". The next day is not blocked. Another allowed person confirms in the cash book; the open confirmation is one line in "Meine Aufgaben" (AUT-4642).

### "Zahlart berichtigen" (added 2026-12-26)

For an invoice or old-system payment booked with the wrong payment kind, also of a closed day. Germany only. The rights for correcting a payment apply (see "Who May Do What").

- One action books the reversal and the new payment together, with a reason.
- If the day is closed and its count difference came from this mistake, the same action takes that difference back. Example: 500.00 by card booked as cash, closed with −500.00. The correction books −500.00 cash, +500.00 card and +500.00 difference; the till holds what it held before.
- "Expected cash never below 0.00" is checked once, after all movements.
- The closed day is unchanged. The movements belong to the open period and do not count against the terminal total of that period.

## After a Database Restore

A restore loses the business data written after the restore point. The provider still has the signatures, but ACP cannot rebuild a movement from them: the business data is entered again. Before anybody takes money at the site:

1. Download the TSE export of every register that signed after the restore point. Its transactions after that point are the list of what is missing.
2. Re-create what the list refers to and is lost in ACP (orders, invoices, credit notes).
3. In the restored ACP, close the old register with **counted = expected**. No difference is booked there, so no movement number is used again. Then take it out of use.
4. Set up a new register with a new serial number. Put the cash of the restored closing into it as its first `Geldtransit` (from the bank); accounting clears this entry against the old register, because no bank statement line exists for it.
5. Enter every missing movement on the new register, oldest first. Payments as a "Nacherfassung" with the original time and, as paper receipt number, the old receipt number. Payouts, expenses and transfers with their normal action and the old movement number in the reason.
6. Count the till and close. From this closing the movements reach the accounting export, each once. Movements that had already reached accounting before the restore are removed there by accounting.

The provider then holds two signatures for the same money: the lost one and the new one. The list from step 1 is kept with the process documentation and links both. Whether this is enough is open for the tax adviser (AUT-4493).

## Slice 6: Export, Archive, Reporting

- Every closing is sent to the provider's DSFinV-K API. The API checks it later: ACP asks until the state is `COMPLETED`, because only such closings are in an export. A network failure is repeated. `ERROR` is shown to an admin with the provider's reason; the mapping is corrected and the closing is sent again, the stored movements do not change. The register works on meanwhile.
- An owner, admin or accountant can create the DSFinV-K file and the TSE export for a period. Both can be handed to an auditor on a data carrier. Such a period starts at most three months back, because the provider has no older data (older months are in the archive), and the DSFinV-K file waits until every closing of the period is transferred.
- ACP archives the complete TSE export **and** the DSFinV-K file every month and before a TSS is taken out of use, with a checksum, and warns if this fails. The provider deletes after three months. TSE exports run after the closing, because an export can block signing.
- Retention follows the country rule of AUT-4346. For Germany the longest period counts for register data: 10 years.
- "Data for the tax office" lists everything § 146a (4) AO asks for: kind, serial number and certification id of the TSE, kind and serial number of each register, number of registers, dates of purchase and end of use. The dealership sends the report itself. ACP reminds of the one-month period.

## Slice 7: Accounting Export

- Register movements go to the export per closing: cash to the cash account, card to a transit account, against the customer's receivable or the account of the business case.
- The accounts are settings per legal entity without a default. The readiness check names a missing account.
- Every movement is exported exactly once. A payment is not exported a second time by another path.

## Slice 8: Deposits

- After AUT-4444. A deposit needs a customer; order and stock car are optional.
- A stock-car deposit is recorded on the reservation (AUT-4444: received day, payment type, person) and credited to the sale invoice. It is already a payment there and must not be booked a second time; accounting lists open ones on the open items page.
- **Until this slice is finished, the register takes no deposit**, in both countries. The customer pays it by bank transfer, accounting books it, and the order carries a note with the amount. "Other money in" must not be used for it. A site that needs deposits at the counter goes live only after this slice.
- Business case `Anzahlungseinstellung`. The final invoice is written outside the register and deducts the deposit there. Whether the register then also needs a movement `Anzahlungsaufloesung` is decided with this slice and asked in AUT-4493.
- VAT of a deposit: the rate of the later sale. For a margin-scheme car the assumption is 0 % on the register receipt, because the margin is not known yet. This is an open point for the tax adviser (AUT-4493).

## Acceptance Cases

| # | Case | Expected |
|---|---|---|
| 1 | German legal entity set to `REQUIRED_ACP_RKSV`, Austrian one to `REQUIRED_ACP_TSE` | Both refused when saving |
| 2 | Austrian site with ACP signing, before the Austrian slices | Behaviour unchanged |
| 3 | Invoice 119.00 paid in cash | One signed movement 119.00 in the 0 % field, invoice paid, receipt with QR code |
| 4 | Margin-scheme car 12,000.00, 5,000.00 by card | Accepted, 7,000.00 stay open |
| 5 | 150.00 for a workshop invoice of 100.00 and a parts invoice of 50.00 | One receipt, two payments, both invoices paid |
| 6 | Case 5 paid with 120.00 cash and 30.00 card | One movement, two tenders; three payments: first invoice 100.00 cash, second 20.00 cash and 30.00 card; expected cash +120.00 |
| 7 | The same request sent twice | One movement, one signature |
| 8 | Answer lost after the TSE has finished the transaction | Read by id, stored as signed, no second signature |
| 9 | TSE not reachable | Payment stored, receipt says "TSE ausgefallen", outage logged, not signed later |
| 10 | Two users settle the same open balance | One succeeds |
| 11 | Expected cash 80.00, bank deposit 100.00 | Refused |
| 12 | Start 200.00, cash payments 500.00, bank deposit 400.00, counted 298.00 | Expected 300.00, difference −2.00 booked in the same period, note required; next period opens with 298.00 and expects 298.00 |
| 13 | Cash payment 100.00 on day 1, day closed, corrected on day 2 | Movement −100.00 on day 2 with reference; day 1 unchanged; invoice open again; a second correction is refused |
| 14 | Credit note 30.00 paid out in cash | Signed movement −30.00 on the day of the payout |
| 15 | 6,000.00 and later 4,500.00 cash for the same car invoice; or two invoices of 6,000.00 in one cash receipt | Warning at the second payment; warning |
| 16 | Start is answered from the test environment for a live register | Dialog refused, no money taken, invoice stays open |
| 17 | Transfer of a closing to the export API fails | Register works on, transfer repeated, state visible |
| 18 | Period with an unsigned movement | Movement is in the export with its error text |
| 19 | User without access to the site | Not found |
| 20 | Bank transfer | Not in the register, unchanged |
| 21 | Dialog opened and closed without payment | Transaction `CANCELLED`, movement visible, invoice unchanged, no receipt |
| 22 | Server stops after `PENDING` was stored | The job sets the final state; one signature at most, invoice settled |
| 23 | Payment on a `TEST` register in a production tenant | Refused |
| 24 | Paper receipt from a day that is already closed is entered later | Movement in the current period, signed now, original time and number kept |
| 25 | Printer not working | Logged with reason, payment finished, electronic receipt still possible |
| 26 | Export API answers `ERROR` for a closing | Shown with reason, sent again after correction, movements unchanged |
| 27 | TSE fails after the start; the day is closed before it is back | Closing works, next day can start, the open transaction is cancelled later |
| 28 | Company taxed on payments received | Mode refused |
| 29 | Old-system invoice 250.00 paid in cash | Signed `Forderungsaufloesung` 250.00 in the 0 % field with the old number; no invoice and no `payments` row in ACP; expected cash +250.00; in the accounting export once |
| 30 | Case 29 without the old number or date | Refused |
| 31 | The same old number is taken a second time | Notice with the first payment; possible only after confirmation |
| 32 | Deposit before slice 8 | Not offered in the register |
| 33 | A second payout on the same credit note of accounting | Notice with the first payout; possible only after confirmation |
| 34 | 3,000.00 till to safe, then 2,800.00 safe to bank | Safe 200.00; the till does not change with the second step |
| 35 | 100.00 more than the safe holds to the bank | Refused |
| 36 | Payout in cash of an invoice paid by card, without a reason | Refused |

## Out of Scope

Connection of card terminals, cash drawers and coin machines; vouchers; foreign currency; automatic report to the tax office; sales without an invoice (walk-in sales, AUT-3368, get an invoice first).

## Linear Tracking

| Field | Value |
|---|---|
| Issues | AUT-4362; slice 1: AUT-4488; 2: AUT-4492; 3: AUT-4489; 4: AUT-4490; 5: AUT-4491; 6: AUT-4495; 7: AUT-4496; 8: after AUT-4444; provider account: AUT-4494; live signing for Austria: AUT-4497; tax adviser review: AUT-4493 |
