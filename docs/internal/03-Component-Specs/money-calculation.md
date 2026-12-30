---
title: "Money calculation"
date: "2026-12-30"
tags:
  - component-spec
  - finance
  - money
---

# Money calculation

## Rule for sales documents

1. Each line is rounded half up to cents, after its line discount and its share of the document discount.
2. VAT is rounded half up once per rate, on the sum of the rounded line nets.
3. Lines priced incl. VAT get a rounding row, so the total is what was agreed.

## What to call

Do not round yourself. The functions below return rounded amounts.

| Need | Web (`apps/core-web/src/lib/money.ts`) | API (`apps/core-api/src/invoices/`) |
|------|------|------|
| One line, rounded | `roundedLineNet` | `roundedLineNet` (`line-net.ts`) |
| Sum of rounded lines | `sumRoundedLineNets` | `sumRoundedLineNets` (`line-net.ts`) |
| Document: net, VAT, rounding, gross | `computeMoneyTotals` | `computeDocumentAmounts` (`document-amounts.ts`); invoices: `computeStandardInvoiceTotals` (`invoice-snapshot-v2.ts`) |
| Round one amount | `roundMoney`, `roundCents` | `Prisma.Decimal` with `toDecimalPlaces(2, ROUND_HALF_UP)` |

An existing invoice shows the amounts the server sends. The web calculates only what is not saved yet.

## One file of examples

`apps/core-api/src/invoices/money.contract.json` is read by the web test (`lib/money.contract.test.ts`) and the API test
(`invoice-money-contract.spec.ts`). A change of the rule starts with an example there.

## Justified exceptions

These follow another rule and keep their own function:

- unit prices with 4 decimals;
- quantities;
- percentages;
- NoVA;
- supplier bills (they state the supplier's amounts, `purchase-bill-totals.contract.json`);
- formats fixed by law (for example accounting exports and e-invoices).

## CI check

`npm run money-rounding:check` runs in the web and API unit tests. It fails on a new:

- `Math.round(… * 100)`;
- `toFixed(2)` used for calculating: on a sum or product (`(a * b).toFixed(2)`), or read back with `Number(…)`,
  `parseFloat(…)` or `+`. Showing a finished amount, `(cents / 100).toFixed(2)` included, is fine;
- own function named `roundMoney`, `roundCents` or `toCents`.

The existing places are listed per file in `tools/money-rounding-baseline.json`. The list only gets shorter: after you
replace a place, run `npm run money-rounding:baseline` and commit the result. CI also compares the list with `main`.
The list cannot grow: CI rejects a higher count, also under the new path of a moved or renamed file. So replace the own
roundings of a file you move. A new justified exception needs a reviewed change of the check itself
(`tools/money-rounding-lib.mjs`), with the reason in the PR.
