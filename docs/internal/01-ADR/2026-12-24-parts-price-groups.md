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

| Current implementation (`main` eef7928f) | Consequence |
|---|---|
| `CatalogItem.retail_price` is the only sales price of a part. | Trade customers, fleets and other workshops with agreed prices need a manual price on every line. |
| `Customer.labor_price_group_id` exists for labor only. | There is no counterpart for parts. |
| `MarginRule` derives the *common* sales price from cost or supplier list price, by brand, revenue group and cost range. It has no customer, site or validity. | It answers "what does this part cost at the counter", not "what does this customer pay". |
| Workshop lines, part requests, mechanic lines, labor packages, voice commands, position plans and the sales order each read `retail_price` themselves. | A customer price added in one place would be missing in the others. |
| [AUT-3381](https://linear.app/auto-core-platform/issue/AUT-3381) is decided: a fixed parts discount in percent on the customer, price groups later. | This record must extend that decision, not replace it. |

A local test import from an older dealer system showed that a large share of net parts sales went to customers in price groups, and that sites had different prices for the same part. Neither can be stored today.

## Decision Drivers

- One price for the same part, customer, site and day in every screen and document.
- The user can see why a price was used.
- Existing tenants without groups see no change.
- Rules from an older system can be imported without being rewritten by hand.

## Decision

### 1. One resolver

All callers get a part's sales price from one server-side function, `resolvePartsPrice`. Direct reads of `retail_price` for a document line are replaced. The function is pure (data in, price and reason out). The caller loads the rules once per document, never once per line.

### 2. Order of prices

1. Manual price on the line.
2. Price of the customer's parts price group (first matching rule).
3. The customer's fixed parts discount (AUT-3381), on the base price of step 4 or 5.
4. Sales price of the site, if one is stored.
5. Common sales price `CatalogItem.retail_price`.

If a customer has a group and a fixed discount, the group's rule wins. The fixed discount applies only when no rule matches. The two are never added together.

### 3. Price groups with ordered rules

- `PartsPriceGroup`: code, name, active flag, tenant-owned. `Customer.parts_price_group_id` is optional.
- `PartsPriceRule`: sequence, optional brand, revenue group, price range, site and validity, and exactly one calculation: markup on cost, discount on the sales price, or fixed percentage of the supplier list price.
- **The first matching rule by sequence wins.** The sequence is unique within a group. Overlaps are allowed, because "special case before general case" needs them, but saving and importing shows them as a warning.
- Ranges are half-open (from ≤ value < to), like `MarginRule`. The rule states which value is tested: unit cost or unit sales price.
- A rule that cannot calculate (no cost, no list price) is skipped, and the reason is shown. It never produces a price of 0.

### 4. Site price is optional

`CatalogItemSitePrice` holds a sales price for one part and one site. Without a row the common price applies. The site of the **document** decides, never the active site switcher ([ADR-0022](2026-08-31-site-operational-scope.md)). A site condition on `MarginRule` is a later step.

### 5. The line keeps its reason

The line stores base price, percentage, rule, group code and source (`MANUAL`, `GROUP_RULE`, `CUSTOMER_DISCOUNT`, `SITE_PRICE`, `COMMON_PRICE`) at the moment of pricing. Follow-on documents copy these values. A later change of rules, group or customer never changes an existing line. "Recalculate prices" is an explicit action on a draft.

The discount is shown on the line by default. A price from "markup on cost" is shown as a plain price, because showing a discount would reveal the cost.

### 6. Relation to MarginRule

`MarginRule` stays unchanged. It creates the common sales price when costs change. Price groups start from the result. The rounding function is shared.

## Consequences

### Positive

- The same price in counter sale, workshop, estimate and invoice.
- A single customer discount remains the simple case and needs no group.
- Rules of older systems can be mapped one to one in most cases.

### Negative

- Seven places in the code move to the resolver, each with its own tests.
- Priced lines carry more columns.
- Users can build rule sets that are hard to understand; a preview is therefore part of the first version.

### Neutral

- Labor prices are not touched.
- Promotions, quantity breaks and a "best price wins" mode are out of scope.

## Alternatives Considered

Open source first: licences and activity read on 2026-12-24 from the repositories and package registries. Nothing was installed.

| Option | Finding | Result |
|---|---|---|
| [ERPNext pricing rules](https://github.com/frappe/erpnext) (GPL-3.0) | Closest model: brand, item group, customer group, site, dates, range. An unresolved tie raises an error at sale time. | Reference. Part of a whole ERP in Python. We reject ties when saving instead. |
| [Odoo price lists](https://github.com/odoo/odoo) (LGPL-3) | Base price, cost or other list; fixed sort by specificity. | Reference for base types and for telling manual prices apart. |
| [Tryton price lists](https://github.com/tryton/tryton) (GPL-3) | Ordered lines, first match wins. | Reference. Our matching follows this idea. |
| [Medusa pricing](https://github.com/medusajs/medusa) (MIT, enterprise parts excluded) | Stored amounts with rules; no markup on cost seen. | Rejected: wrong model. |
| [Vendure](https://github.com/vendurehq/vendure) (GPL-3 or commercial) | A hook for own price logic, no rule table seen. | Rejected: we would write the logic anyway. |
| [GoRules Zen](https://github.com/gorules/zen) (MIT) | Decision tables with first match and trace, Node binding. | Not now. It would add a second rule store beside PostgreSQL for five fixed columns. Reconsider if tenants need free-form rules. |
| [json-rules-engine](https://github.com/CacheControl/json-rules-engine) (ISC) | Rules with equal priority run in parallel; the winner logic stays ours. | Rejected. |
| Extend `MarginRule` with a customer group | One table | Rejected: mixes "how the common price is made" with "what this customer pays". |
| Price list per customer | Easy to understand | Rejected: a row per part and customer; rules cover it with a few lines. |

**Result: build.** The matching is small. Ideas are taken from the references, no code is copied (GPL terms).

## Implementation Strategy

1. `resolvePartsPrice` with steps 1, 3 and 5; move all callers. No visible change without a customer discount.
2. Price groups, rules, preview, line reason.
3. Import for groups, rules and the customer assignment.
4. Site prices.

Each step is one issue and can ship alone.

## Validation

- A test that fails when code outside the resolver reads `retail_price` to price a document line.
- The same part, customer, site and day gives the same price in all callers (table-driven test).
- Acceptance cases of the feature spec.

## Pragmatic Enforcer Analysis

| Aspect | Score | Note |
|---|---|---|
| Necessity | 8/10 | Dealers with trade customers cannot move without agreed prices. |
| Complexity | 4/10 | Two tables, one pure function, an optional site price. |
| Ratio | 0.5 | Appropriate. |

Simpler option: only the fixed customer discount (AUT-3381). It ships first and stays valid, but cannot express prices that differ by brand or price range.

## References

- [Parts price groups spec](../02-Feature-Specs/Sales/parts-price-groups.md)
- [ADR-0022](2026-08-31-site-operational-scope.md), [ADR-0031](2026-10-19-incadea-migration-hard-cutover.md), [ADR-0037](2026-11-08-guarded-price-operation-journal.md)
- Code: `apps/core-api/src/margin-rule/retail-from-cost.util.ts`, `apps/core-api/src/margin-rule/margin-rule.order.ts`

---

## Linear Tracking

| Field | Value |
|-------|-------|
| Issues | AUT-4354, AUT-4442; related AUT-3381 |
