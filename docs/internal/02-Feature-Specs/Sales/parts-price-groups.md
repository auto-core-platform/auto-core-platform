---
title: "Parts Price Groups and Site Prices"
date: "2026-12-24"
module: Sales
status: accepted
linear-project: ""
linear-milestone: ""
tags: [feature-spec, parts, pricing, customer, migration]
---

# Parts Price Groups and Site Prices

## Summary

Customers can have a parts price group with ordered rules. Every document line gets its price from one function and shows where the price came from. The decision and the reasons are in [ADR-0056](../../01-ADR/2026-12-24-parts-price-groups.md). Status: accepted on 2026-12-25; nothing here is implemented yet.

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

The import of open workshop orders (AUT-631, in `main` since 24 December 2026) creates lines with the price from the file. It stores `MANUAL`; nothing is recalculated.

**Places that calculate the total of a workshop line.** They ignore a discount today and move to one shared function for the line net. If one is missed, estimate and invoice differ.

- `workshop/workshop-estimate-lines.helpers.ts`, `workshop/workshop-position-plan.math.ts`, `workshop-command/workshop-command.resolve.ts`
- `invoices/invoice-split.helpers.ts` (`splitGoodwillLine`), `warranty-claim/warranty-claim.rules.ts`
- `invoices/invoice-creation.helpers.ts` knows discounts; check that the workshop path passes them
- Web: line editor, board and other screens with line totals; PDFs of order and estimate

Rules: workshop lines accept only `PERCENTAGE` (`DiscountType`) in the first version. On a line with a gross price the percentage applies to the gross line total. When a goodwill line is split, the net after discount is split and the two parts carry no discount of their own.

## Database Impact

| Table | Fields |
|---|---|
| `parts_groups` | `tenant_id`, `code` (unique per tenant), `name`, `is_active` |
| `catalog_items` | `parts_group_id?` |
| `parts_price_lists` | `tenant_id`, `code` (unique per tenant), `name`, `is_active` |
| `parts_price_list_items` | `tenant_id`, `price_list_id`, `catalog_item_id`, `price` (greater than 0), `valid_from`; unique per list, part and `valid_from` |
| `parts_price_groups` | `tenant_id`, `code` (unique per tenant), `name`, `is_active`, `is_default` (at most one per tenant), timestamps |
| `parts_price_rules` | `tenant_id`, `group_id`, `sequence` (unique per group), `name`, `brand_id?`, `parts_group_id?`, `revenue_group_id?`, `range_basis?` (`COST`, `SALES_PRICE`), `range_min?`, `range_max?`, `valid_from?`, `valid_to?`, `basis` (`SALES_PRICE`, `COST`, `PRICE_LIST`), `price_list_id?` (required for `PRICE_LIST`, otherwise empty), `markup_percent` (default 0), `discount_percent` (default 0), `is_active` |
| `margin_rules` | `site_id?`, `parts_group_id?`, `price_list_id?`. Part group and price list are only allowed together with a site; rules without a site stay as today |
| `catalog_item_site_prices` | `tenant_id`, `catalog_item_id`, `site_id`, `sales_price` (greater than 0); unique per part and site |
| `customers` | `parts_price_group_id?`, `show_parts_discount` (default true), `parts_discount_percent?` (0–100, AUT-3381) |
| `cost_bearer_payers` | `parts_price_group_id?`, for warranty and internal, next to the labor price group |
| `sales_orders`, `workshop_orders`, `invoices` | `show_parts_discount?`, copied from the deciding customer |
| `workshop_task_line_items` | `line_discount_type?`, `line_discount_value?`, same meaning as on sales order and invoice lines |
| `workshop_task_line_items`, `sales_order_items`, `invoice_items` | `price_source?`, `price_group_code?`, `price_rule_id?`, `priced_at?` |

Estimates have no line table; the same values go into the JSON snapshot of the estimate version. Existing lines keep empty values, and nothing is recalculated. Everything in this table is new; on `main` a part has only brand and revenue group, and the only list price is `VendorArticle.last_rrp`.

References are composite with `tenant_id` where the target has such a key; otherwise the service checks the tenant. Groups and rules used by a line are deactivated, not deleted; `docs/deletion-policy.md` is updated with the implementation.

`valid_from` and `valid_to` are calendar days and both inclusive ([ADR-0045](../../01-ADR/2026-12-13-pure-date-values.md)). The day on which the line is priced decides, in the time zone of the site.

## Price Resolution

Input: part (brand, part group, revenue group, `CatalogItem.cost_price`, common price, price list prices), deciding customer (group, fixed discount), cost bearer with its payer (found by the make of the **vehicle**), site, day, optional manual or package price.

1. A manual price is returned unchanged with source `MANUAL`; a package price with source `PACKAGE`.
2. Base price = fixed price of the site, otherwise the first margin rule **of this site** that matches and can calculate, otherwise the common price. A margin rule of a site calculates from its price list or, without one, from cost, plus its markup and its own rounding. `use_supplier_rrp` is not allowed on such a rule.
3. Cost bearer goodwill: base price, end. Cost bearer warranty or internal: the payer is found exactly as for the invoice (`resolveCostBearerPayer`): by the make of the **vehicle** (`make_brand_id`), otherwise the payer for all makes. The brand of the part plays no role here. The payer's price group applies. Without a payer or without a group: base price, end; a missing payer is not an error when pricing. The customer's own group and discount never apply.
4. With an active group: go through active rules by `sequence`. A rule matches when every filled condition matches. The first match that can calculate wins.
   - `unit_price` = basis × (1 + `markup_percent` / 100)
   - line discount = `discount_percent`
   - Basis: `SALES_PRICE` = the base price of step 2; `COST` = `CatalogItem.cost_price`; `PRICE_LIST` = the price with the newest `valid_from` that is not after the day.
   - A condition on the part group does not match a part without one.
   - A rule with markup 0 and discount 0 is allowed. It means "this price, no discount" and stops the search.
5. Without a match: `unit_price` = base price, line discount = the customer's fixed discount, if any.

**Limits.** A discount is from 0 to 100 percent. A markup is 0 or more, never negative; a lower price is written as a discount. Values outside are refused on save and are a row error on import.

`range_basis = SALES_PRICE` tests the base price of step 2. The cost basis is `CatalogItem.cost_price`, the value the part shows. The average cost of the stock valuation is deliberately not used, because it would change prices with every goods receipt.

**Rounding.** Decimal arithmetic, half-up. `unit_price` has two decimals. A percentage discount is calculated on quantity × unit price and rounded once per line, exactly like the existing line discount of sales orders. Example: 100 × 10.33 with 15 % = 1,033.00 − 154.95 = 878.05, at the counter and in the workshop. With a markup, `unit_price` is rounded first: list price 10.33 with 20 % markup = 12.40 (12.396); 100 pieces with 10 % discount = 1,240.00 − 124.00 = 1,116.00.

**No price.** If the base price is 0 or missing and no rule can calculate from cost or a price list, the result is 0.00 with the mark "no price", as today: the line shows a warning, and the existing check stops an estimate with such a line. The resolver never turns a missing price into a discount.

A net price below cost is a warning on the line, not a refusal. A user without permission to see costs gets the warning without the amount.

**Discount hidden from the customer.** If `show_parts_discount` is off, printed estimates, orders and invoices show no discount column. They show line total ÷ quantity as the unit price, with up to four decimals; the line total is unchanged. Example: 878.05 ÷ 100 = 8.7805. If four decimals do not multiply back to the line total, the line total counts. Staff still see price and discount. Structured e-invoices keep unit price and allowance, because their amounts are checked by calculation; the user gets a hint about this. For a hybrid e-invoice (PDF with XML) the switch has no effect at all, so that both parts show the same prices.

**When prices are calculated.** When a line is created, and on "recalculate prices". Changing the quantity does not change the price. Changing the customer, the bill-to customer or the cost bearer asks whether prices are recalculated. Lines with a manual price stay as they are.

## API

- `POST /api/parts-prices/resolve`: customer, bill-to customer, vehicle (optional, required for warranty and internal lines on a workshop order), site, cost bearer and part ids → price, discount, source, group and "below cost" per part. Used by all screens.
- `GET/POST/PATCH /api/parts-price-groups`, with nested rules saved as one ordered list
- `POST /api/parts-price-groups/preview`: like resolve, plus the rule and the skipped rules with reason
- `GET/POST/PATCH /api/parts-groups` and `/api/parts-price-lists`; prices of a list are maintained by import
- `PUT/DELETE /api/catalog-items/:id/site-prices/:siteId` (last step)

Line endpoints accept `price_source`. The server recalculates lines that are not `MANUAL` when they are created and returns `price_changed: true` if its price differs from the one sent. A missing `price_source` counts as `MANUAL`. Saving an existing line without a price change is not a creation: price and source stay, also when an old client sends no `price_source`.

Resolve follows the permission to create the document. Read of groups follows customers and parts. Write needs a tenant administrator, like margin rules. A site price can only be written for a site the user is authorized for. OpenAPI and generated types are regenerated with the implementation.

## User Interface

- Settings → Prices: list of groups; one group page with the ordered rules and a test box (part, site, date → price and rule). Part groups and price lists have their own pages. The page of a price list shows the date of its newest prices.
- Customer: field "Teilepreisgruppe" next to the labor price group, and the switch "Teilerabatt auf Belegen zeigen". A new customer gets the default group if one is set.
- Line: base price, discount in percent and a short text such as "Preisgruppe WERKSTATT". For rules on the cost basis the markup is not shown.
- The discount stays editable on the line. An edited discount or price makes the line `MANUAL`.
- Texts in German and English.

## Import (proposed for a later format revision)

These files come after customers and parts; part groups come before parts. They become part of the canonical format only when a new revision is accepted; version 1.1 stays unchanged.

| File | Columns |
|---|---|
| `parts_groups.csv` | `external_id,code,name` |
| `parts_price_lists.csv` | `external_id,code,name` |
| `parts_price_list_items.csv` | `external_id,price_list_external_id,part_external_id,price,valid_from` |
| `parts_price_groups.csv` | `external_id,code,name,is_default` |
| `parts_price_rules.csv` | `external_id,group_external_id,sequence,name,brand,part_group_code,revenue_group_code,range_basis,range_min,range_max,valid_from,valid_to,basis,price_list_code,markup_percent,discount_percent` |
| `site_margin_rules.csv` | `external_id,site_code,priority,name,brand,part_group_code,price_list_code,markup_percent,rounding` |
| `part_site_prices.csv` (last step) | `external_id,part_external_id,site_code,retail_price` |

New optional columns: `part_group_code` in `parts.csv`; `parts_price_group_code` (like `labor_price_group_code`) and `show_parts_discount` in `customers.csv`.

- **Sequence.** Many old systems have no sequence; the most specific rule wins there. The extractor then writes the sequence in this order: brand and part group, brand only, part group only, neither. Rules with the same conditions are ordered by the newest start date, then by the highest lower limit of the range.
- **Default group.** Private customers can be in a group too. The import takes this over as it is. The dry run shows the number of customers per group, so that nobody mistakes it for an error.
- **Payers.** The groups of warranty and internal payers are set by hand in the settings, because they are few.

- An unknown brand, part group, revenue group or price list is a row error. A condition is never dropped silently, because the rule would then match more parts.
- A rule of the old system that ACP cannot express (for example a quantity break or a negative markup) is a row error and listed, so that a person replaces it.
- Expired rules are reported and skipped.
- The dry run lists overlapping rules, customers without a known group, and parts whose price differs between sites.
- Different prices per site: the extractor delivers the site rules of the old system. The dry run compares the calculated price with the old site price and lists only the parts that no rule explains. Until site rules exist, the import reports parts with different prices per site and does not pick one.

## Acceptance Cases

Base price 100.00 unless stated.

| # | Case | Expected |
|---|---|---|
| 1 | Customer without group or discount, part with a price | Same price as today |
| 2 | Fixed discount 15 % | Unit price 100.00, discount 15 %, net 85.00, `CUSTOMER_DISCOUNT` |
| 3 | Group rule: sales price, discount 20 %; customer also has a fixed discount of 15 % | Net 80.00; the discounts are not added |
| 4 | Two rules match | The lower sequence wins |
| 5 | Range 10–50 and value 50.00 | No match (upper bound excluded) |
| 6 | Rule on the cost basis, cost missing or 0.00 | Rule skipped, reason in the preview, next rule used |
| 7 | `valid_to` is today | Rule matches |
| 8 | Fixed site price 90.00, no group | 90.00 at this site, 100.00 at the other |
| 9 | Manual price, then customer change with recalculation | Manual line unchanged |
| 10 | Rule changed after the line was created | Line unchanged |
| 11 | 100 pieces, base 10.33, discount 15 % | 878.05 in sales order, workshop order and invoice |
| 12 | Order customer without group, bill-to customer in a group | Group of the bill-to customer |
| 13 | Customer in a group, line with cost bearer warranty, payer without a group | Base price 100.00 |
| 14 | Goodwill line 100.00 with a discount of 15 % typed by hand, customer share 50 % | Customer 42.50, goodwill 42.50 |
| 15 | Package item with price 75.00, customer in a group | 75.00, source `PACKAGE` |
| 16 | Browser sends 100.00 as `GROUP_RULE`, server calculates 80.00 | 80.00 stored, `price_changed` true |
| 17 | Client without `price_source` | Price as sent, `MANUAL` |
| 18 | Part with price 0.00 and no cost | 0.00 with warning, as today |
| 19 | Another tenant's group | Not found |
| 20 | List price 50.00; rule: price list, markup 20 %, discount 10 %; 1 piece | Unit price 60.00, discount 10 %, net 54.00 |
| 21 | Rule on a price list that has no price for the part | Rule skipped, reason in the preview, next rule used |
| 22 | List price 50.00 from 1 January and 55.00 from 1 March; line priced on 28 February | 50.00 is used |
| 23 | Warranty line; payer's group: sales price, discount 15 %; the customer's own group has 20 % | Net 85.00 |
| 24 | Goodwill line, payer has a group | Base price 100.00 |
| 25 | List price 80.00; margin rule of site A: price list, markup 15 %; none for site B | Base price 92.00 at A (`SITE_RULE`), 100.00 at B |
| 26 | Site A as in 25, customer in a group: sales price, discount 10 % | Net 82.80 at A |
| 27 | Case 11 with "show parts discount" off | Printed 100 × 8.7805 = 878.05, no discount column; stored line unchanged |
| 28 | Rule for brand X and part group P before rule for brand X; part of brand X without a part group | The second rule is used |
| 29 | First matching rule: sales price, markup 0, discount 0; a later rule has a discount of 20 % | Net 100.00 |
| 30 | New customer, a default group is set | Group assigned and visible |
| 31 | Warranty line on a vehicle of make A, part of brand B; payer for A: group with 15 % discount, payer for B: group with 30 % | Net 85.00 (payer of the vehicle's make) |

## Out of Scope

Quantity breaks, promotions, "best price wins", prices per customer and part, a site condition on customer rules (they start from the site's base price), rounding per customer rule, limits per user, a price group from a service contract of the vehicle, labor prices, vehicle prices.

## Linear Tracking

| Field | Value |
|---|---|
| Issues | AUT-4354, AUT-4442; related AUT-3381 |
