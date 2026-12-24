---
title: "Parts Price Groups and Site Prices"
date: "2026-12-24"
module: Sales
status: proposed
linear-project: ""
linear-milestone: ""
tags: [feature-spec, parts, pricing, customer, migration]
---

# Parts Price Groups and Site Prices

## Summary

Customers can have a parts price group with ordered rules. Every document line gets its price from one function and shows where the price came from. The decision and the reasons are in [ADR-0056](../../01-ADR/2026-12-24-parts-price-groups.md). Status: proposed; nothing here is implemented.

## User Stories

- As parts sales, I add a part for a trade customer and get the agreed price without typing it.
- As a service advisor, I see on the line which rule made the price.
- As an owner, I change a rule for all customers of a group in one place and test it before saving.
- As migration operations, I import groups, rules and the customer assignment with a preview.

## Database Impact (proposed)

| Table | Fields |
|---|---|
| `parts_price_groups` | `tenant_id`, `code` (unique per tenant), `name`, `is_active`, timestamps |
| `parts_price_rules` | `tenant_id`, `group_id`, `sequence` (unique per group), `name`, `brand_id?`, `revenue_group_id?`, `site_id?`, `range_basis?` (`COST`, `SALES_PRICE`), `range_min?`, `range_max?`, `valid_from?`, `valid_to?`, `calculation` (`MARKUP_ON_COST`, `DISCOUNT_ON_SALES_PRICE`, `PERCENT_OF_LIST_PRICE`), `percent`, `rounding`, `is_active` |
| `catalog_item_site_prices` | `tenant_id`, `catalog_item_id`, `site_id`, `sales_price`; unique per part and site |
| `customers` | `parts_price_group_id?` |
| Part lines (workshop order, estimate, sales order) | `price_source`, `price_base_amount?`, `price_percent?`, `price_group_code?`, `price_rule_id?`, `priced_at` |

All references are composite with `tenant_id`. Groups and rules used by a line are deactivated, not deleted; `docs/deletion-policy.md` is updated with the implementation. Prices are net and use decimal arithmetic, rounded half-up to cents once, at the end.

`valid_from` and `valid_to` are calendar days and both inclusive ([ADR-0045](../../01-ADR/2026-12-13-pure-date-values.md)). The document date decides, in the time zone of the site.

## Price Resolution

Input: part (brand, revenue group, cost, sales price, supplier list price), customer (group, fixed discount), site, document date, optional manual price.

1. A manual price is returned unchanged with source `MANUAL`.
2. Base price = site price, otherwise common price.
3. With an active group: go through active rules by `sequence`. A rule matches when every filled condition matches. The first match that can calculate wins.
   - `MARKUP_ON_COST`: cost × (1 + percent / 100)
   - `DISCOUNT_ON_SALES_PRICE`: base price × (1 − percent / 100)
   - `PERCENT_OF_LIST_PRICE`: supplier list price × percent / 100
4. Without a match: base price with the customer's fixed discount, if any.
5. Otherwise the base price.

A result below cost is a warning on the line, not a refusal. A user without permission to see costs gets the warning without the amount. No usable base price gives no price and a clear message, never 0.00.

**Which cost is used:** the same cost value the line stores as its cost estimate today. Cost lookups stay in one place.

## API (proposed)

- `GET/POST/PATCH /api/parts-price-groups`, with nested rules saved as one ordered list
- `POST /api/parts-price-groups/preview`: part, customer or group, site, date → price, source, rule, skipped rules with reason
- `PUT/DELETE /api/catalog-items/:id/site-prices/:siteId`

Read follows the permission for customers and parts. Write needs a tenant administrator, like margin rules. A site price can only be written for a site the user is authorized for. OpenAPI and generated types are regenerated with the implementation.

## User Interface

- Settings → Prices: list of groups; one group page with the ordered rules and a test box (part, date → price and rule).
- Customer: field "Teilepreisgruppe" next to the labor price group.
- Line: discount in percent, and a short text such as "Preisgruppe WERKSTATT, Regel 20". Prices from "markup on cost" show only the group.
- Changing the customer of a draft asks whether prices are recalculated. Lines with a manual price stay as they are.
- Texts in German and English.

## Import (proposed for a later format revision)

Three files after customers and parts. They become part of the canonical format only when a new revision is accepted; version 1.1 stays unchanged.

| File | Columns |
|---|---|
| `parts_price_groups.csv` | `external_id,code,name` |
| `parts_price_rules.csv` | `external_id,group_external_id,sequence,brand,revenue_group_code,site_code,range_basis,range_min,range_max,valid_from,valid_to,calculation,percent` |
| `part_site_prices.csv` | `external_id,part_external_id,site_code,retail_price` |

The customer assignment is a new optional column `parts_price_group_code` in `customers.csv`, like `labor_price_group_code`.

- An unknown brand, revenue group or site is a row error. A condition is never dropped silently, because the rule would then match more parts.
- Expired rules are reported and skipped.
- The dry run lists overlapping rules, customers without a known group, and parts whose price differs between sites.
- Until site prices exist, the import reports parts with different prices per site and does not pick one.

## Acceptance Cases

| # | Case | Expected |
|---|---|---|
| 1 | Customer without group or discount | Same price as today |
| 2 | Fixed discount 15 %, base 100.00 | 85.00, source `CUSTOMER_DISCOUNT` |
| 3 | Group rule 20 % discount and fixed discount 15 % | 80.00; the discounts are not added |
| 4 | Two rules match | The lower sequence wins |
| 5 | Range 10–50 and value 50.00 | No match (upper bound excluded) |
| 6 | `MARKUP_ON_COST` without cost | Rule skipped, reason in the preview, next rule used |
| 7 | `valid_to` is the document date | Rule matches |
| 8 | Site price 90.00, common price 100.00, no group | 90.00 at this site, 100.00 at the other |
| 9 | Manual price | Stays, also after a customer change |
| 10 | Rule changed after the order was created | The existing line is unchanged |
| 11 | Same part, customer, site and day in all callers | Same price |
| 12 | Another tenant's group | Not found |

## Out of Scope

Quantity breaks, promotions, "best price wins", prices per customer and part, labor prices, vehicle prices.

## Linear Tracking

| Field | Value |
|---|---|
| Issues | AUT-4354, AUT-4442; related AUT-3381 |
