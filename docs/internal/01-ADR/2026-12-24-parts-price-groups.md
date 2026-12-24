---
title: "ADR-0056: One Sales Price Resolver With Parts Price Groups and Optional Site Prices"
date: "2026-12-24"
status: proposed
deciders: "Product Owner (open), Engineering Team"
linear-project: ""
linear-milestone: ""
tags:
  - adr
  - parts
  - pricing
  - customer
  - migration
---

# ADR-0056: One Sales Price Resolver With Parts Price Groups and Optional Site Prices

## Status

**Proposed** (2026-12-24). Answers the open questions of [AUT-4354](https://linear.app/auto-core-platform/issue/AUT-4354) (price groups) and [AUT-4442](https://linear.app/auto-core-platform/issue/AUT-4442) (price per site) with a recommendation. The Product Owner accepts or changes it. No schema or runtime change ships with this record. The contract is in the [feature spec](../02-Feature-Specs/Sales/parts-price-groups.md).

## Context

| Current implementation (`main` 4377fd60) | Consequence |
|---|---|
| `CatalogItem.retail_price` is the only sales price of a part. | Trade customers, fleets and other workshops with agreed prices need a manual price on every line. |
| `Customer.labor_price_group_id` exists for labor only. | There is no counterpart for parts. |
| `CatalogItem` has brand and revenue group, but **no part group and no list price**. The only list price is `VendorArticle.last_rrp`, one value per vendor. | Rules by part group or on the manufacturer's price list cannot be stored. |
| `CostBearerPayer` names the payer for warranty, goodwill and internal lines, per brand, with an optional labor price group. | There is no counterpart for parts. |
| `MarginRule` derives the *common* sales price from cost or supplier list price, by brand, revenue group and cost range. It has no customer, site or validity. | It answers "what does this part cost at the counter", not "what does this customer pay". |
| Many places set a part price themselves. On the server: part requests, mechanic lines, labor packages, position plans, voice commands and catalog hits with a signed token. In the browser: sales order, workshop line editor and invoice draft copy `retail_price` and send it as `unit_price`. | A customer price added in one place would be missing in the others. The server cannot tell a default price from a manual one. |
| [AUT-3381](https://linear.app/auto-core-platform/issue/AUT-3381) is decided: a fixed parts discount in percent on the customer, price groups later. | This record must extend that decision, not replace it. |

A local test import from an older dealer system showed that many parts are sold to customers in price groups, and that sites had different prices for the same part. Neither can be stored today. A closer look at the rules of that system changed the first version of this record:

- Nearly every rule names a make, and about three quarters also a part group. Price ranges and validity dates were not used.
- Most rules calculate from named price lists (for example the manufacturer's list price), not from the part's own sales price. Some combine a markup and a discount.
- Private customers were in a price group too. "Customer without a group" was not the normal case.
- Warranty payers had their own, lower prices.
- The price differences between sites came from a few dozen markups per site and make, not from prices typed per part.

## Decision Drivers

- One price for the same part, customer, site and day in every screen and document.
- The user can see why a price was used.
- Existing tenants without groups see no change.
- Rules from an older system can be imported without being rewritten by hand.

## Decision

### 1. One resolver

All callers get a part's sales price from one server-side function, `resolvePartsPrice`. The function is pure (data in, price and reason out). The caller loads the rules once per document, never once per line.

The web app asks the server through one batch endpoint and no longer copies `retail_price` into a line. Each line sends its `price_source`. When a line is created or repriced, the server calculates every line that is not `MANUAL` itself and stores its own result. If that differs from the price the browser showed, the answer says so and the screen shows a hint. A client that sends no `price_source` is treated as `MANUAL`, so older clients keep working.

### 2. Order of prices

1. Manual price on the line.
2. Fixed price of a labor package item (as today).
3. Price of the parts price group (first matching rule).
4. The customer's fixed parts discount (AUT-3381), on the base price.
5. Base price: fixed price of the site, otherwise the price from a margin rule of the site, otherwise the common sales price `CatalogItem.retail_price`.

If a customer has a group and a fixed discount, the group's rule wins. The fixed discount applies only when no rule matches. The two are never added together.

### 3. Which customer decides

The bill-to customer of the document if there is one, otherwise the order customer. For lines whose cost bearer is warranty, goodwill or internal, neither group nor discount of the customer applies, because somebody else pays. For **warranty and internal** lines the parts price group of the payer (`CostBearerPayer`, like its labor price group), found by the make of the vehicle, not by the brand of the part, applies; without one, the base price. Goodwill lines always use the base price, because such a line is split between two payers after pricing.

### 4. Price groups with ordered rules

- `PartsPriceGroup`: code, name, active flag, tenant-owned. `Customer.parts_price_group_id` is optional. One group per tenant can be the default for new customers.
- `PartsGroup` (new): code and name; `CatalogItem.parts_group_id` is optional. It is not the revenue group: that one decides account and tax, this one decides prices.
- `PartsPriceList` (new): a named list with dated prices per part, for example the manufacturer's list price. It does not belong to a vendor.
- `PartsPriceRule`: sequence, optional conditions (brand, part group, revenue group, price range, validity) and one calculation: a **basis** (base price, cost or a named price list), a **markup** and a **discount** in percent. Markup and discount may be used together; both can be 0.
- **The first matching rule by sequence wins.** The sequence is unique within a group. Overlaps are allowed, because "special case before general case" needs them, but saving and importing shows them as a warning. There is no hidden order such as "most specific wins". An import from a system that works that way writes the sequence accordingly: brand with part group, then brand, then part group, then the rest.
- Ranges are half-open (from ≤ value < to), like `MarginRule`. The rule states which value is tested: unit cost or base price.
- A rule that cannot calculate is skipped, and the preview shows the reason. A basis of 0 or less counts as missing.

### 5. Site prices: rules first, fixed prices second

1. **`MarginRule` gets an optional site**, and an optional part group and price list. A rule with a site never writes `CatalogItem.retail_price`; the resolver uses it to calculate the base price for that site. Rules without a site work as today.
2. **`CatalogItemSitePrice`**, a fixed price for one part and one site, comes later and only for exceptions. It wins over the rule.

A few rules replace thousands of single prices, which would be out of date after the next price list. The site of the **document** decides, never the active site switcher ([ADR-0022](2026-08-31-site-operational-scope.md)). Customer rules have no site condition; they start from the base price of the site.

### 6. A percentage is stored as a discount, once

A discount is never hidden in the unit price and never applied twice. `unit_price` is the basis plus markup, and the discount percentage goes into the line discount fields. Sales order and invoice lines have these fields; workshop lines get the same two. The line never shows the basis or the markup when the basis is the cost, because that would reveal the cost.

Whether the **customer sees** the discount is a switch on the customer ("show parts discount", default on), copied to the document. If it is off, printed documents show the net price only. The stored line is the same in both cases.

### 7. The line keeps its reason

The line stores source (`MANUAL`, `PACKAGE`, `GROUP_RULE`, `CUSTOMER_DISCOUNT`, `SITE_PRICE`, `SITE_RULE`, `COMMON_PRICE`), group code, rule and time of pricing. Follow-on documents copy these values. A later change of rules, group or customer never changes an existing line. "Recalculate prices" is an explicit action on a draft.

### 8. Relation to MarginRule

`MarginRule` answers "what does this part cost at the counter", now also per site. Price groups answer "what does this customer pay" and start from the result or from a named list. A rule without a site keeps its behaviour.

## Consequences

### Positive

- The same price in counter sale, workshop, estimate and invoice.
- A single customer discount remains the simple case and needs no group.
- Bases, conditions and combined percentages seen in the test import can be expressed. A rule that still does not fit is a row error, never a silent change. How many remain is known only after a rehearsal.

### Negative

- All server callers and three browser screens move to the resolver, each with its own tests.
- Priced lines carry more columns; every place that calculates a workshop line total must learn the line discount (list in the spec). This is the largest part of step 1.
- Part groups and price lists are two new kinds of master data that somebody must keep up to date. Without the manufacturer's current list, rules based on it calculate old prices.
- Users can build rule sets that are hard to understand; a preview is therefore part of the first version.

### Neutral

- Labor prices are not touched.
- Promotions, quantity breaks, "best price wins", rounding per customer rule and limits per user (minimum margin, highest discount) are out of scope.
- `VendorArticle.last_rrp` stays the offer of one vendor and is not a basis. A named list avoids the question which vendor counts.

## Alternatives Considered

Open source first: licences and activity read on 2026-12-24 from the repositories and package registries. Nothing was installed.

| Option | Finding | Result |
|---|---|---|
| [ERPNext pricing rules](https://github.com/frappe/erpnext) (GPL-3.0) | Closest model: brand, item group, customer group, site, dates, range. An unresolved tie raises an error at sale time. | Reference. Part of a whole ERP in Python. We reject ties when saving instead. |
| [Odoo price lists](https://github.com/odoo/odoo) (LGPL-3) | Base price, cost or other list; fixed sort by specificity. | Reference for base types and for telling manual prices apart. |
| [Tryton price lists](https://github.com/tryton/tryton) (GPL-3) | Ordered lines, first match wins. | Reference. Our matching follows this idea. |
| [Medusa pricing](https://github.com/medusajs/medusa) (MIT, enterprise parts excluded) | Stored amounts with rules; no markup on cost seen. | Rejected: wrong model. |
| [Vendure](https://github.com/vendurehq/vendure) (GPL-3 or commercial) | A hook for own price logic, no rule table seen. | Rejected: we would write the logic anyway. |
| [GoRules Zen](https://github.com/gorules/zen) (MIT) | Decision tables with first match and trace, Node binding. | Not now. It would add a second rule store beside PostgreSQL for a few fixed columns. Reconsider if tenants need free-form rules. |
| [json-rules-engine](https://github.com/CacheControl/json-rules-engine) (ISC) | Rules with equal priority run in parallel; the winner logic stays ours. | Rejected. |
| Extend `MarginRule` with a customer group | One table | Rejected: mixes "how the common price is made" with "what this customer pays". |
| Price list per customer | Easy to understand | Rejected: a row per part and customer; rules cover it with a few lines. |

**Result: build.** The matching is small. Ideas are taken from the references, no code is copied (GPL terms).

## Implementation Strategy

1. `resolvePartsPrice`, the batch endpoint, `price_source` and the discount fields on workshop lines; move all callers. Includes the fixed customer discount. No visible change without one.
2. Part groups and named price lists, including their import.
3. Price groups, rules, preview, line reason, group for warranty and internal payers, switch "show parts discount".
4. Import for groups, rules and the customer assignment.
5. Site condition on margin rules.
6. Fixed site prices, only if exceptions remain.

Each step is one issue and can ship alone.

## Validation

- A test that fails when server code outside the resolver reads `retail_price` to price a document line, and a web test per screen that the price comes from the endpoint.
- The same part, customer, site and day gives the same price in all callers (table-driven test).
- Acceptance cases of the feature spec.

## Pragmatic Enforcer Analysis

| Aspect | Score | Note |
|---|---|---|
| Necessity | 8/10 | Dealers with trade customers cannot move without agreed prices. |
| Complexity | 6/10 | Five new tables with step 3, a sixth for fixed site prices, one pure function. |
| Ratio | 0.75 | Appropriate, because each step ships alone. |

Simpler option: only the fixed customer discount (AUT-3381). It ships first and stays valid, but cannot express prices that differ by brand or part group. A version without part groups and price lists was the first proposal; it would have refused most rules of the test import.

## References

- [Parts price groups spec](../02-Feature-Specs/Sales/parts-price-groups.md)
- [ADR-0022](2026-08-31-site-operational-scope.md), [ADR-0031](2026-10-19-incadea-migration-hard-cutover.md), [ADR-0037](2026-11-08-guarded-price-operation-journal.md)
- Code: `apps/core-api/src/margin-rule/retail-from-cost.util.ts`, `apps/core-api/src/margin-rule/margin-rule.order.ts`

---

## Linear Tracking

| Field | Value |
|-------|-------|
| Issues | AUT-4354, AUT-4442; related AUT-3381 |
