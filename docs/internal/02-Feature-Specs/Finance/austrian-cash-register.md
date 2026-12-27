---
title: "Austrian Cash Register in ACP (RKSV)"
date: "2026-12-25"
module: Finance
status: accepted
status-note: "accepted by the Product Owner, 2026-12-25; tax adviser review open (AUT-4493); not implemented"
linear-project: ""
linear-milestone: ""
tags: [feature-spec, finance, cash-register, austria, rksv]
---

# Austrian Cash Register in ACP (RKSV)

## Summary

ACP is the cash register in Austria and in Germany, with one screen, one cash book and one daily closing. Decision: [ADR-0057](../../01-ADR/2026-12-24-german-cash-register.md). This spec describes only what is **different in Austria**. Everything not named here follows the [German spec](german-cash-register.md): payment of several invoices, cash and card in one receipt, cash movements, count, closing, corrections, and [who may do what](german-cash-register.md#who-may-do-what) with its limits and register user lists.

It extends the first slice in [at-settlement-rksv](at-settlement-rksv.md). Where the two differ, this spec is the target. Accepted on 2026-12-25 before the review by a tax adviser. Nothing here is implemented yet.

## What Is Missing Today

Checked in the code on 2026-12-25:

| Point | Today | Needed |
|---|---|---|
| Live signing | HTTP calls for sign and retrieve built (AUT-4497), switched off by default, never run against fiskaly, see [at-settlement-rksv](at-settlement-rksv.md#live-connection-aut-4497) | Test with the provider account (AUT-4494) |
| VAT | Only invoices with 20 % on every line | All invoices |
| Used cars under the margin scheme | Refused | Allowed |
| Register setup | Ids are typed by hand, register must exist at the provider | Setup in ACP |
| Provider not reachable | Invoice stays open, no receipt | Payment counts, receipt with note, signed later |
| Receipt | QR code data on the screen | Printed and electronic receipt |
| Annual receipt, data export | Built (AUT-4500), not run against the provider | Checked, printed, archived |
| Cash book, count, closing | Not covered | Same as in Germany |

## Rules Read on 2026-12-25

Source: [decree of the Ministry of Finance, BMF-AV 175/2026 of 29 September 2026](https://findok.bmf.gv.at/findok/iwg/84/84683/84683.1.pdf), and [SIGN AT 1.2.8](https://workspace.fiskaly.com/specs/spec-sign-at.json).

| Topic | Rule | Section |
|---|---|---|
| Paying an existing invoice | Recorded in the register, no VAT a second time. The receipt may refer to the invoice number only. Condition: the invoice is already recorded for VAT; ACP takes payments only for issued or finalized invoices. | 2.4.11 |
| VAT field | A payment with reference to an invoice belongs to the 0 % field (case 3); a split by rate is also allowed | 4.6.6 |
| Margin-scheme car | The **full sales price** is recorded with 0 % (case 4) | 4.6.6 |
| Text on the receipt | Do not call it "0 % VAT". Refer to the invoice instead. | 4.6.6 |
| Electronic receipt | Allowed by e-mail or on a screen facing the customer. The customer can ask for paper until closing time. | 4.2 |
| Register or signature fails | Amounts are entered afterwards. An outage of more than 48 hours is reported through FinanzOnline. | 3.6 |
| Annual receipt | Print, keep, check by 15 February | 4.5.7 |
| Zero receipt | On request of the authority a receipt with 0.00 is recorded at once and handed over | 3.7 |
| Data log (DEP) | Saved at least every three months on an external medium, unchangeable | 3.2.1.4 |
| Receipt contents | Line texts are not part of the log format, but must be exportable too | 3.2.1.3 |

## Differences to Germany

| Topic | Germany | Austria |
|---|---|---|
| Mode | `REQUIRED_ACP_TSE` | `REQUIRED_ACP_RKSV` |
| Signing | Start when the dialog opens, end when paid | One call when paid |
| Invoice payment | `NULL` field | `vat_rate` `ZERO`, line text "Zahlung zu Rechnung …" |
| Failure text | "TSE ausgefallen" | "Sicherheitseinrichtung ausgefallen" |
| After a failure | **Never** signed later | **Always** signed later, with the same receipt id |
| Old-system invoice | `Forderungsaufloesung`, `NULL` field | `ZERO`, line text "Zahlung zu Rechnung …" with old number and date, signed |
| Cash movements that are no sale (bank deposit, change money, private, other money in, small expense, count difference) | Signed | Recorded in the cash book, not signed: final state `NOT_REQUIRED` |
| Yearly duty | – | Annual receipt |
| Data for the auditor | DSFinV-K and TSE export | DEP export as JSON, plus the receipt contents from ACP |
| Register report | By the dealership | Through the provider with the FinanzOnline web service user |

## Slice AT 1: Setup

- An owner or admin enters the FinanzOnline **register web service user** of the company. ACP sends it to the provider, does not show it again and never logs it. It is not the normal FinanzOnline login.
- Per legal entity ACP uses its own managed organization at the provider with its own API key, because an organization can have only one active signature unit. Order: FinanzOnline login, create the signature unit with the VAT id or tax number, set it to `INITIALIZED`, then create each register and set it to `REGISTERED` and `INITIALIZED`.
- The start receipt is checked by FinanzOnline through the provider. ACP stores result and receipt and offers the print. Before a positive result the register cannot take a payment.
- The register number is given by the provider (`cash_register_serial_number`), stored and printed on every signed receipt. It is unique per legal entity.
- New table `register_receipts` for receipts that the provider creates itself: register, provider receipt id and number, type (`INITIALIZATION`, `MONTHLY_CLOSE`, `YEARLY_CLOSE`, `DECOMMISSION`, `SIGNATURE_CREATION_UNIT_FAULT_CLEARANCE`), time, answer, result of the FinanzOnline check, time of the print. ACP fetches them from the provider's receipt list.
- `register_outages` also gets the kind `PROVIDER`.
- End of use: only when no receipt waits for signing. ACP sets the register to `DECOMMISSIONED`, stores the final receipt and a last data export.
- Registers, movements and closings use the common tables of the German spec. `cash_registers` and `cash_movements` get a country. The old tables `fiscal_registers` and `fiscal_receipts` stay readable; new payments no longer use them once slice AT 2 is switched on.
- Count and daily closing follow [slice 5 of the German spec](german-cash-register.md#slice-5-count-and-daily-closing) (AUT-4491). The difference movement is `NOT_REQUIRED`, and `NOT_REQUIRED` never counts as unsigned. "Zahlart berichtigen" is not offered yet. After a database restore the lost receipts are entered again as described [there](german-cash-register.md#after-a-database-restore), with the data log of the provider as the list.

## Slice AT 2: Take a Payment

- Same screen as in Germany. The movement goes directly from `DRAFT` to `PENDING`; there is no provider call when the dialog opens.
- Every invoice payment is sent as `ZERO` with one line per invoice. Therefore 20 %, 13 %, 10 %, 0 %, mixed and margin-scheme invoices are all allowed. The guards `ACP_VAT_RATE` and "STANDARD only" are removed for this mode.
- **Payment of an old-system invoice** follows slice 4 of the German spec and is signed like every invoice payment: `ZERO` with the old invoice number and date. The old system already recorded the invoice for VAT, so the rule in 2.4.11 fits. It creates no `payments` row and reaches accounting with the closing export. A payout for an old-system invoice is signed like a payout on a credit note.
- A cash movement that is no sale goes from `DRAFT` directly to `NOT_REQUIRED`. It is never sent to the provider and does not count as unsigned. Its correction is `NOT_REQUIRED` too.
- A correction of a signed movement uses `receipt_type` `CANCELLATION` with reversed signs. A payout on a credit note is a `NORMAL` receipt with a negative amount; this is checked in the test environment first.
- **Zero receipt:** every user of the register can create a signed receipt with 0.00 at any time (`NORMAL`, `ZERO` 0.00, text "Nullbeleg") and print it, for example for an inspection. It is a movement without payment.
- ACP sends one request at a time per register (row lock).
- The receipt shows company, register number, receipt number, date and time, invoice numbers and amounts, payment kinds, total and the QR code, and the text "Umsatzsteuer siehe Rechnung". Printed or electronic, as in Germany; ACP stores which way was chosen.

### Provider Not Reachable

| State | Meaning | Payment |
|---|---|---|
| `UNSIGNED_REPLAY_PENDING` | Money taken, not signed yet | `SETTLED` |

Allowed changes: `PENDING` to `SIGNED` or `UNSIGNED_REPLAY_PENDING`, and `UNSIGNED_REPLAY_PENDING` to `SIGNED`. `UNSIGNED_TSE_FAILURE` does not exist in Austria; the job that finishes movements after a crash uses `UNSIGNED_REPLAY_PENDING` instead. A movement in this state does **not** block the daily closing: it belongs to the period in which the money was taken, and the closing shows the number of unsigned movements. Later signing fills in only state, provider answer and signing time. Amounts, period and closing totals never change, also behind a fiscal lock date.

- After 5 seconds ACP asks once for the receipt by its id. If the provider answers that the id is unknown, ACP sends the same request once more. Without an answer, or with a server error, the payment **counts**.
- The outage receipt shows company, ACP movement number, date and time from ACP, invoice numbers, amounts, payment kinds, the text "Sicherheitseinrichtung ausgefallen" and a QR code with this text. Receipt number and register number of the provider are left out. ACP keeps a copy.
- Every request carries the ACP movement number and the ACP time in `metadata` from the start, because the provider's signing time of a late receipt is later.
- As soon as the provider answers, ACP sends the stored requests again, oldest first, with the **same** receipt id and body. Then the state becomes `SIGNED`. While receipts are waiting, a new payment joins the end of the same queue. If its turn does not come within the 5 seconds, it also gets the outage receipt. The receipt already given stays valid; a duplicate is marked as duplicate.
- An answer with `signed: false` is complete: the provider uses a substitute signature, reports the outage and creates the closing zero receipt itself. The movement becomes `SIGNED` with `signed = false`, and the receipt gets the same note.
- After 24 hours of outage ACP warns the owner. Before 48 hours are over the outage must be reported. If the provider's API answers, the owner or admin confirms and ACP sets the register to `OUTAGE`. If it does not answer, ACP shows register number and start time, the dealership reports the outage itself in FinanzOnline, and the user records date and time of the report. The end is reported the same way as the start.
- A register in `OUTAGE` cannot sign: ACP first sets it to `INITIALIZED`, then sends the stored requests. How the provider reacts to an outage that was reported by hand is checked in the test environment.
- A rejected request (4xx) also becomes `UNSIGNED_REPLAY_PENDING` and alerts an admin. If the cause is outside the body (login, register state), it is repaired and the same request is sent again. If the body itself is wrong, ACP first checks by id that no receipt exists; then an admin releases a corrected body with the **same** receipt id and unchanged amounts, and both versions are kept. Such a movement does not stop the ones behind it, except its own correction.
- **Correction of a payment that waits for signing:** allowed. The correction takes the next place in the queue and is sent only after its original is `SIGNED`. The original payments become `REVERSED` when the correction is `SIGNED` or `UNSIGNED_REPLAY_PENDING`; then the invoice is open again. The original is always signed, never dropped.
- If ACP itself is down, paper receipts are entered afterwards as in Germany, with a reference to the paper receipt number and `ZERO`.

## Slice AT 3: Annual Receipt, Data Export

Built with AUT-4500.

### Time of the Annual Receipt

The decree asks for the annual receipt at the end of the year, in principle by 31 December. **Checked on 2026-12-26 in the provider's published API ([SIGN AT 1.2.8](https://workspace.fiskaly.com/specs/spec-sign-at.json)): ACP cannot ask for it on 31 December.** A caller can only sign `NORMAL`, `CANCELLATION` and `TRAINING` receipts. `YEARLY_CLOSE` and `MONTHLY_CLOSE` are created and checked by the provider itself, "whenever required (e.g. at the beginning of a new year)". The provider's test environment was **not** run for this check, because no provider account exists yet (AUT-4494).

So ACP triggers it at the beginning of January. This limit stays open for the tax adviser (AUT-4493, row 2i).

### The Job

- It runs every hour and looks at every Austrian register in use. When nothing closed since the current month began (Austrian time), it signs a `NORMAL` receipt with 0.00 ("Nullbeleg"). The provider then creates the close of the period before. In January that is the annual receipt. The job waits until the new month has begun in Austrian time **and** in UTC, because the provider's period boundary is not documented (AUT-4494): the first run that signs is at 01:17 on 1 January (02:17 in summer time on the first of a month).
- The receipt id comes from register and day, so running the job again on that day, or repeating after a lost answer, never makes a second receipt. When the provider signed the receipt but created no close, the job signs a new one on the next day, at most one a day, until the close exists.
- While movements of the register wait for signing, the job signs nothing, so that they stay in their period. Sending them is part of slice AT 2, which must send them before this job signs.
- A register in `OUTAGE`, an unreachable or refusing provider, or a provider that creates no close is shown on the register with its reason and first time. The job checks again every hour.
- ACP stores the annual receipt and the result of the FinanzOnline check, offers the print under the register's receipts, and warns on the register from 15 January until the result is positive. Last day is 15 February.

### Months Without Use

The provider's documentation does not say what happens to monthly receipts when a register was not used for several months, and the test environment was not run (AUT-4494). ACP therefore does both:

- It closes the gap going forward: the job signs the 0.00 receipt in every month in which nothing closed yet, so an idle register still gets a monthly receipt.
- It warns: a past month (other than December) without its own monthly receipt, counting one later receipt for one month only, is listed on the register.

### Archive and Download

- After each month ACP stores the complete data log and the receipt contents, each with a SHA-256 checksum. The stored rows cannot be changed or deleted (database trigger). A failed export is shown on the register and repeated. The archive is taken after the receipts of the same run; when the annual receipt failed there, the December archive does not hold it and a later log does. The law asks for every three months.
- The log has no line texts. The receipt contents list every receipt of the log with its amounts, the line texts the provider signed, ACP number, time, invoice numbers and payment kinds, and the cash book with its unsigned movements. A log entry that no provider receipt explains makes the monthly export fail.
- Taking a register out of use stores a last copy of both.
- An owner, admin or accountant downloads log and receipt contents for a period in Settings, Cash registers, Export. An auditor may ask for them within two working days.
- The dealership keeps a copy outside ACP (external medium, 3.2.1.4) with the same download.
- Retention: at least 7 years, longer when a tax case is open (AUT-4346). ACP deletes no archived export.

Not yet done, because it needs the provider's test environment: an exported log was **not** checked with the public tool `a-sit-plus/at-registrierkassen-mustercode`.

## Acceptance Cases

| # | Case | Expected |
|---|---|---|
| A1 | Invoice 120.00 with 20 %, paid in cash | Request with `ZERO` 120.00, invoice paid, receipt refers to the invoice |
| A2 | Margin-scheme car 12,000.00, card | Request with `ZERO` 12,000.00, no VAT on the receipt |
| A3 | Invoice with 20 % and 10 % lines | Accepted |
| A4 | 150.00 for invoices of 100.00 and 50.00, 120.00 cash and 30.00 card | One receipt, two lines, two payment kinds, three payments |
| A5 | Provider not reachable, reachable after one hour | Payment counts at once, receipt with note, later signed with the same id, exactly one receipt at the provider |
| A6 | Two payments during the outage | Sent in the original order |
| A7 | Answer `signed: false` | Stored as complete, note on the receipt, not sent again |
| A8 | Outage of 25 hours | Owner is warned. Provider API reachable: after confirmation the register is `OUTAGE`. Not reachable: instruction for FinanzOnline, time of the report is stored |
| A9 | Start receipt check fails | No payment possible, reason visible |
| A10 | Bank deposit 400.00 | In the cash book as `NOT_REQUIRED`, no provider call, expected cash falls; the closing shows 0 unsigned movements |
| A11 | Register without a payment since 28 December | Annual receipt exists on 2 January, check result stored |
| A12 | Monthly export fails | Repeated, owner sees it |
| A13 | Correction of a payment of 120.00 | `CANCELLATION` −120.00, invoice open again |
| A14 | Company in Germany | Austrian mode refused |
| A15 | Payment on a `TEST` register in a production tenant | Refused |
| A16 | Day closed with one waiting receipt | Closing works; receipt signed the next day, closing unchanged |
| A17 | Server stops after `PENDING` | Job reads by id, sends the same request once, otherwise `UNSIGNED_REPLAY_PENDING` |
| A18 | Payment and its correction, both during the outage | Afterwards two receipts at the provider, `NORMAL` first, then `CANCELLATION`; invoice open |
| A19 | Inspector asks for a zero receipt | Signed 0.00 receipt printed, no payment, expected cash unchanged |
| A20 | Export for a period | Data log and receipt contents have the same receipts and amounts |
| A21 | Old-system invoice 250.00 paid in cash | Request with `ZERO` 250.00 and the old number, signed; no invoice and no `payments` row in ACP; expected cash +250.00; in the accounting export once |

## Open Points for the Tax Adviser (AUT-4493)

- Invoice and cash payment in one go at the counter: is the reference with the 0 % field also right there?
- Deposits without an invoice: they need the VAT rate of the later sale. Built with AUT-4444.
- Negative `NORMAL` receipt for a payout on a credit note.
- Annual receipt created on 1 January instead of 31 December (the provider offers no other way, see [Time of the Annual Receipt](#time-of-the-annual-receipt)), and December receipts that are signed only in January.
- Companies taxed on payments received: ACP does not refuse them in Austria, because the 0 % field only refers to the invoice and does not decide when the VAT is due. Is that right?

## Before the First Real Site

Before the live environment is switched on:

- [ ] Contract with the provider.
- [ ] FinanzOnline register web service user exists.
- [ ] Outage with later signing, negative receipt and export were tested in the test environment.
- [ ] The export was accepted by the public check tool.
- [ ] Annual and monthly receipts, also after several unused months, were tested in the test environment.
- [ ] Tax adviser reviewed the open points, or the dealership and the Product Owner record in writing that they start without it.

After an owner switched it on, before the first payment:

- [ ] Register set up; start receipt checked by FinanzOnline and printed.

## Out of Scope

Same as in the German spec. Also: companies with their own closed register system, mobile groups, vouchers.

## Linear Tracking

| Field | Value |
|---|---|
| Issues | live connection: AUT-4497; AT 1: AUT-4498; AT 2: AUT-4499; AT 3: AUT-4500; shared with Germany: AUT-4488 to AUT-4491, AUT-4496; provider account: AUT-4494; tax adviser review: AUT-4493 |
