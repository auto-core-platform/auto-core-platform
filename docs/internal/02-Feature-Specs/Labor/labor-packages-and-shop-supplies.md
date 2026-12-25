---
title: "Labor packages and shop supplies surcharge (AUT-643)"
date: "2026-12-05"
module: "Labor"
status: implemented
tags: [feature-spec, labor, workshop]
---

# Labor packages and shop supplies surcharge (AUT-643)

## Labor packages
- A **package** (`LaborPackage`, unique `code` per tenant) has **versions** (`LaborPackageVersion`) and each version has **items** (`LaborPackageItem`: LABOR, PART or TEXT).
- A version carries an inclusive validity window (`valid_from`, optional `valid_to`), an optional **fixed net price** and an optional fitment (make, model, year range). Windows of one package must not overlap (`LABOR_PACKAGE_VERSION_OVERLAP`).
- LABOR items reference a labor operation (id or code), PART items a catalog part (id or SKU), TEXT items only carry a description. At least one LABOR/PART item per version.
- Adding a version closes an open-ended earlier version the day before the new one starts. Existing versions can be corrected via the version PATCH endpoint; lines already added to tasks keep their own prices.

### Adding a package to a task
`POST /api/workshop/orders/:id/tasks/:taskId/package-lines { packageId }` (permission `workshop.task.lines.edit`).
- Uses the version valid today (calendar day in the site's time zone, same as the picker and the "Gültig ab" prefill) for the order vehicle; none → 422 `WORKSHOP_PACKAGE_NO_VALID_VERSION`.
- Inserts one task line per item, tagged with `package_version_id` and a shared `package_group_id`.
- With a fixed price the price is distributed over the lines in whole cents (decimal-safe, remainder on a residual line), so the lines sum exactly to the fixed price. Without one, item prices are used.
- Estimate/invoice rendering groups lines by `package_group_id`; the API exposes `packageVersionId` / `packageGroupId` on line items.

### Package picker
`GET /api/labor/packages/applicable?vehicleId=&search=&offset=` returns active packages with a version that is valid today and fits the vehicle, 100 per page, ordered by code. Fit is checked before paging, so `hasMore` counts fitting packages only. Every search word must match code or name; a package whose code equals the whole search comes first.

### Administration
Settings → Labor → "Labor packages": list, create, add a version, (de)activate. API: `labor/packages` (read: `labor.read`, write: `labor.operation.manage`).

## Shop supplies surcharge (Kleinmaterial)
Configured per legal entity (Settings → Legal entities): enabled, percent, base (LABOR / PARTS / BOTH), net cap, revenue group.
- Added automatically as a FEE line when the invoice **draft** is created. Re-drafting never duplicates it (`is_shop_supplies` flag), and the line stays editable/removable until finalisation.
- Only lines the customer pays count, including the customer share of goodwill lines. Lines of other cost bearers (for example WARRANTY or INTERNAL) carry no surcharge.
- Half-up cent rounding, then capped by the net cap.

## Import
`LABOR_PACKAGE` imports `labor_packages.csv` then `labor_package_items.csv` (see migration CSV format).

## Known limits
- Estimate/invoice PDF "one package block" layout is not rendered yet; grouping data is available on the lines.
- LABOR_PACKAGE import has no undo.
