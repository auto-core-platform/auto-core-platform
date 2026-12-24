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

## Callers to Move (checked on `main` 4377fd60)

| Where | Today |
|---|---|
| `mechanic/mechanic-execution.service.ts` | `retail_price`, else 0 |
| `workshop/workshop-part-requests.service.ts` | `retail_price`, else 0 |
| `labor/package/labor-package-expand.ts` | Package price, else `retail_price`, else 0 |
| `workshop/workshop-position-plan.service.ts` | `retail_price` |
| `workshop-command/workshop-command.resolve.ts` | `retail_price` |
| `workshop/workshop-catalog-line.service.ts` | Price from the signed catalog hit; it also writes `retail_price` |
| Web: `SalesOrderCreate.tsx`, `TaskLineItemEditor.tsx`, `useInvoicePartSearch.ts` | Copy `retail_price` in the browser and send `unit_price` |

`pending-action-executor/pending-action-executor.line-item.ts` creates workshop lines with the price of an approved proposal. It stores `MANUAL`.

**Places that calculate the total of a workshop line.** They ignore a discount today and move to one shared function for the line net. If one is missed, estimate and invoice differ.

- `workshop/workshop-estimate-lines.helpers.ts`, `workshop/workshop-position-plan.math.ts`, `workshop-command/workshop-command.resolve.ts`
- `invoices/invoice-split.helpers.ts` (`splitGoodwillLine`), `warranty-claim/warranty-claim.rules.ts`
- `invoices/invoice-creation.helpers.ts` knows discounts; check that the workshop path passes them
- Web: line editor, board and other screens with line totals; PDFs of order and estimate

Rules: workshop lines accept only `PERCENTAGE` (`DiscountType`) in the first version. On a line with a gross price the percentage applies to the gross line total. When a goodwill line is split, the net after discount is split and the two parts carry no discount of their own.

## Database Impact (proposed)

| Table | Fields |
|---|---|
| `parts_price_groups` | `tenant_id`, `code` (unique per tenant), `name`, `is_active`, timestamps |
| `parts_price_rules` | `tenant_id`, `group_id`, `sequence` (unique per group), `name`, `brand_id?`, `revenue_group_id?`, `range_basis?` (`COST`, `SALES_PRICE`), `range_min?`, `range_max?`, `valid_from?`, `valid_to?`, `calculation` (`MARKUP_ON_COST`, `DISCOUNT_ON_SALES_PRICE`), `percent`, `is_active` |
| `catalog_item_site_prices` | `tenant_id`, `catalog_item_id`, `site_id`, `sales_price` (greater than 0); unique per part and site |
| `customers` | `parts_price_group_id?` |
| `workshop_task_line_items` | `line_discount_type?`, `line_discount_value?`, same meaning as on sales order and invoice lines |
| `workshop_task_line_items`, `sales_order_items`, `invoice_items` | `price_source?`, `price_group_code?`, `price_rule_id?`, `priced_at?` |

Estimates have no line table; the same values go into the JSON snapshot of the estimate version. Existing lines keep empty values, and nothing is recalculated.

References are composite with `tenant_id` where the target has such a key; otherwise the service checks the tenant. Groups and rules used by a line are deactivated, not deleted; `docs/deletion-policy.md` is updated with the implementation.

`valid_from` and `valid_to` are calendar days and both inclusive ([ADR-0045](../../01-ADR/2026-12-13-pure-date-values.md)). The day on which the line is priced decides, in the time zone of the site.

## Price Resolution

Input: part (brand, revenue group, `CatalogItem.cost_price`, base price), deciding customer (group, fixed discount), cost bearer, site, day, optional manual or package price.

1. A manual price is returned unchanged with source `MANUAL`; a package price with source `PACKAGE`.
2. Base price = site price, otherwise common price.
3. For cost bearer warranty, goodwill or internal: base price, end.
4. With an active group: go through active rules by `sequence`. A rule matches when every filled condition matches. The first match that can calculate wins.
   - `MARKUP_ON_COST`: `unit_price` = cost × (1 + percent / 100), no line discount
   - `DISCOUNT_ON_SALES_PRICE`: `unit_price` = base price, line discount = percent
5. Without a match: `unit_price` = base price, line discount = the customer's fixed discount, if any.

**Limits.** A discount is more than 0 and at most 100 percent. A markup is 0 or more; a price below cost is only possible as a manual price or through a discount. Values outside are refused on save and are a row error on import.

`range_basis = SALES_PRICE` tests the base price of step 2. Cost is `CatalogItem.cost_price`, the value the part shows. The average cost of the stock valuation is deliberately not used, because it would change prices with every goods receipt.

**Rounding.** Decimal arithmetic, half-up. `unit_price` has two decimals. A percentage discount is calculated on quantity × unit price and rounded once per line, exactly like the existing line discount of sales orders. Example: 100 × 10.33 with 15 % = 1,033.00 − 154.95 = 878.05, at the counter and in the workshop.

**No price.** If the base price is 0 or missing and no rule can calculate from cost, the result is 0.00 with the mark "no price", as today: the line shows a warning, and the existing check stops an estimate with such a line. The resolver never turns a missing price into a discount.

A net price below cost is a warning on the line, not a refusal. A user without permission to see costs gets the warning without the amount.

**When prices are calculated.** When a line is created, and on "recalculate prices". Changing the quantity does not change the price. Changing the customer, the bill-to customer or the cost bearer asks whether prices are recalculated. Lines with a manual price stay as they are.

## API (proposed)

- `POST /api/parts-prices/resolve`: customer, bill-to customer, site, cost bearer and part ids → price, discount, source, group and "below cost" per part. Used by all screens.
- `GET/POST/PATCH /api/parts-price-groups`, with nested rules saved as one ordered list
- `POST /api/parts-price-groups/preview`: like resolve, plus the rule and the skipped rules with reason
- `PUT/DELETE /api/catalog-items/:id/site-prices/:siteId`

Line endpoints accept `price_source`. The server recalculates lines that are not `MANUAL` when they are created and returns `price_changed: true` if its price differs from the one sent. A missing `price_source` counts as `MANUAL`. Saving an existing line without a price change is not a creation: price and source stay, also when an old client sends no `price_source`.

Resolve follows the permission to create the document. Read of groups follows customers and parts. Write needs a tenant administrator, like margin rules. A site price can only be written for a site the user is authorized for. OpenAPI and generated types are regenerated with the implementation.

## User Interface

- Settings → Prices: list of groups; one group page with the ordered rules and a test box (part, date → price and rule).
- Customer: field "Teilepreisgruppe" next to the labor price group.
- Line: base price, discount in percent and a short text such as "Preisgruppe WERKSTATT". Prices from "markup on cost" show only the group.
- The discount stays editable on the line. An edited discount or price makes the line `MANUAL`.
- Texts in German and English.

## Import (proposed for a later format revision)

Three files after customers and parts. They become part of the canonical format only when a new revision is accepted; version 1.1 stays unchanged.

| File | Columns |
|---|---|
| `parts_price_groups.csv` | `external_id,code,name` |
| `parts_price_rules.csv` | `external_id,group_external_id,sequence,name,brand,revenue_group_code,range_basis,range_min,range_max,valid_from,valid_to,calculation,percent` |
| `part_site_prices.csv` | `external_id,part_external_id,site_code,retail_price` |

The customer assignment is a new optional column `parts_price_group_code` in `customers.csv`, like `labor_price_group_code`.

- An unknown brand or revenue group is a row error. A condition is never dropped silently, because the rule would then match more parts.
- A rule of the old system that ACP cannot express (for example on the supplier list price or per site) is a row error and listed, so that a person replaces it.
- Expired rules are reported and skipped.
- The dry run lists overlapping rules, customers without a known group, and parts whose price differs between sites.
- Until site prices exist, the import reports parts with different prices per site and does not pick one.

## Acceptance Cases

Base price 100.00 unless stated.

| # | Case | Expected |
|---|---|---|
| 1 | Customer without group or discount, part with a price | Same price as today |
| 2 | Fixed discount 15 % | Unit price 100.00, discount 15 %, net 85.00, `CUSTOMER_DISCOUNT` |
| 3 | Group rule 20 % and fixed discount 15 % | Net 80.00; the discounts are not added |
| 4 | Two rules match | The lower sequence wins |
| 5 | Range 10–50 and value 50.00 | No match (upper bound excluded) |
| 6 | `MARKUP_ON_COST` with cost missing or 0.00 | Rule skipped, reason in the preview, next rule used |
| 7 | `valid_to` is today | Rule matches |
| 8 | Site price 90.00, no group | 90.00 at this site, 100.00 at the other |
| 9 | Manual price, then customer change with recalculation | Manual line unchanged |
| 10 | Rule changed after the line was created | Line unchanged |
| 11 | 100 pieces, base 10.33, discount 15 % | 878.05 in sales order, workshop order and invoice |
| 12 | Order customer without group, bill-to customer in a group | Group of the bill-to customer |
| 13 | Customer in a group, line with cost bearer warranty | Base price 100.00 |
| 14 | Goodwill line 100.00 with a discount of 15 % typed by hand, customer share 50 % | Customer 42.50, goodwill 42.50 |
| 15 | Package item with price 75.00, customer in a group | 75.00, source `PACKAGE` |
| 16 | Browser sends 100.00 as `GROUP_RULE`, server calculates 80.00 | 80.00 stored, `price_changed` true |
| 17 | Client without `price_source` | Price as sent, `MANUAL` |
| 18 | Part with price 0.00 and no cost | 0.00 with warning, as today |
| 19 | Another tenant's group | Not found |

## Out of Scope

Quantity breaks, promotions, "best price wins", prices per customer and part, rules on the supplier list price, rules per site, rounding per rule, price groups for warranty payers, labor prices, vehicle prices.

## Linear Tracking

| Field | Value |
|---|---|
| Issues | AUT-4354, AUT-4442; related AUT-3381 |
