---
title: "Site Brands and OEM Dealer Codes"
date: "2026-12-21"
module: "platform"
status: draft
linear-project: ""
linear-milestone: ""
tags:
  - feature-spec
  - platform
  - site
  - brand
---

# Site Brands and OEM Dealer Codes

## Summary

A dealer group sells and services different makes at different sites, and each OEM identifies a site by its own dealer number, often with a separate service number. ACP has tenant-wide `Brand` master data and `Site` (ADR-0022) but no link between them. This spec adds `SiteBrand`: which makes a site is authorized for (sales, service) and the OEM codes per site and make.

Slice 1 ships the master data **together with its first consumer**, a hint at workshop intake when the vehicle's make is not authorized for service at the order's site. A settings table without a consumer is not built on its own.

Related: [ADR-0022](../../01-ADR/2026-08-31-site-operational-scope.md) (site scope, composite FKs), [ADR-0024](../../01-ADR/2026-09-27-legal-entity-document-branding.md) (letterhead belongs to the legal entity), [ADR-0052](../../01-ADR/2026-12-21-controlling-dimensions.md) (brand in controlling), [ADR-0036](../../01-ADR/2026-11-02-frontend-interaction-rules.md) (action registry).

---

## User Stories

- As an **OWNER or ADMIN**, I want to record which makes each site is authorized for, so that the group's franchise structure is in ACP instead of a spreadsheet.
- As an **OWNER or ADMIN**, I want to store the OEM dealer and service numbers per site and make, so that warranty claims and later OEM interfaces use the right number.
- As a **service advisor**, I want to see my site's dealer and service numbers, so that I have them at hand when I call the OEM hotline or use the warranty portal.
- As a **service advisor**, I want a hint at intake when my site is not authorized to service the vehicle's make, so that I do not take in a warranty job we cannot claim.

---

## Requirements / Scenarios (WHEN/THEN)

**Master data**

- **WHEN** an OWNER or ADMIN adds brand *Volkswagen* to site *WIEN* with service number `12345`, **THEN** a `site_brands` row is stored with `is_authorized_service = true`, `is_authorized_sales = false`, and the site's brand list shows it.
- **WHEN** the same brand is added to the same site again, **THEN** the request fails with `409 SITE_BRAND_EXISTS`.
- **WHEN** the selected brand has `isVehicleMake = false`, **THEN** the request fails with `422 BRAND_NOT_VEHICLE_MAKE`.
- **WHEN** the site or brand belongs to another tenant, **THEN** the composite FK rejects it and the API returns `404`.
- **WHEN** both authorization flags would be `false`, **THEN** the request fails with `422 SITE_BRAND_NO_AUTHORIZATION` (remove the row instead).
- **WHEN** an OEM code is sent as `""` or only whitespace, **THEN** it is stored as `null`. Other values are trimmed before validation and storage; longer than 32 characters after trimming fails with `422 OEM_CODE_TOO_LONG`. Codes stay strings so leading zeros are kept.
- **WHEN** a `PATCH` omits `oemDealerCode` or `oemServiceCode`, **THEN** the stored code stays unchanged; **WHEN** it sends `null` or an empty/whitespace string, **THEN** the code is cleared.
- **WHEN** a dealer code is stored on a row with `is_authorized_sales = false`, **THEN** it is accepted: some OEMs issue a main dealer number with a service suffix to service-only shops.
- **WHEN** the same dealer or service code for the same brand already exists at another site of the tenant, **THEN** the row is saved and the response carries a warning (`OEM_DEALER_CODE_SHARED` / `OEM_SERVICE_CODE_SHARED` with the other sites' names), shown as described under UX Compliance. Branch operations such as a body shop that bills the OEM under the main site's number are legitimate; codes are not unique.
- **WHEN** a brand is deactivated (`Brand.isActive = false`), **THEN** its site rows stay and are shown as inactive; new assignments of that brand are refused with `422 BRAND_INACTIVE`.
- **WHEN** a site is deactivated, **THEN** its site-brand rows stay unchanged and are not part of the site-deactivation checks of ADR-0022.
- **WHEN** `PATCH` or `DELETE` names a row `:id` that belongs to another site of the same tenant than `:siteId`, **THEN** the API returns `404` and changes nothing (lookup by `tenant_id`, `site_id` and `id` together).
- **WHEN** a row is removed, **THEN** it is hard-deleted and an audit entry records actor, site, brand and the removed codes.

**Read access**

- **WHEN** any member with an active `SiteMembership` on the site (or OWNER/ADMIN) opens the site's brands, **THEN** they see makes, authorization flags and both OEM codes. The codes are everyday working data, not secrets.

**Intake hint (first consumer)**

- **WHEN** a workshop order is created or its vehicle is changed and the order's site has **no** `site_brands` row with `is_authorized_service = true` for the vehicle's make, **THEN** the order page shows an `InfoHint` "Dieser Standort ist für {Marke} nicht als Servicebetrieb hinterlegt". It never blocks saving.
- **WHEN** the site has no `site_brands` rows at all, **THEN** no hint is shown (the tenant has not configured the feature).
- **WHEN** the vehicle has no make, **THEN** no hint is shown.

---

## Database Impact

### New Tables / Columns

| Table | Column | Type | Nullable | Notes |
|-------|--------|------|----------|-------|
| `site_brands` | `id` | `String` (uuid) | no | `@@unique([tenant_id, id])` |
| | `tenant_id` | `String` | no | `@@index([tenant_id])` |
| | `site_id` | `String` | no | FK `(tenant_id, site_id) → sites (tenant_id, id)` |
| | `brand_id` | `Int` | no | FK `(tenant_id, brand_id) → brands (tenant_id, id)`, `onDelete: Restrict` |
| | `oem_dealer_code` | `String` | yes | Sales / dealer number; trimmed, 1–32 chars when present |
| | `oem_service_code` | `String` | yes | Service number; differs from the dealer code at some OEMs; trimmed, 1–32 chars when present |
| | `is_authorized_sales` | `Boolean` | no | Default `false` |
| | `is_authorized_service` | `Boolean` | no | Default `true` |
| | `createdAt` / `updatedAt` | `DateTime` | no | |

Constraints:

- `@@unique([tenant_id, site_id, brand_id])`; `@@index([tenant_id, site_id])`; `@@index([tenant_id, brand_id])`.
- Non-unique index on `(tenant_id, brand_id, oem_service_code)` for the shared-code warning and later OEM lookups.
- Check constraints in migration SQL: `is_authorized_sales OR is_authorized_service`; for each code `code IS NULL OR (code = btrim(code) AND length(code) BETWEEN 1 AND 32)`, so no empty or padded string reaches the table.

### Modified Tables

| Table | Change | Migration Required? |
|-------|--------|---------------------|
| `sites`, `brands` | Back-relation `siteBrands` only | Yes (additive) |

### Deletion Policy Impact

Add `SiteBrand` to `docs/deletion-policy.md`: configuration row, hard delete allowed, audited; no document references it. Deleting a `Brand` that a site row references is refused (`Restrict`).

---

## API Contract Changes

### New Endpoints

| Method | Route | Request Body | Response | Auth |
|--------|-------|-------------|----------|------|
| GET | `/api/sites/:siteId/brands` | — | `{ siteBrand, warnings[] }[]` | Active `TenantMember`; OWNER/ADMIN or active `SiteMembership` on that site |
| POST | `/api/sites/:siteId/brands` | `{ brandId, oemDealerCode?, oemServiceCode?, isAuthorizedSales, isAuthorizedService }` | `{ siteBrand, warnings[] }` | OWNER/ADMIN |
| PATCH | `/api/sites/:siteId/brands/:id` | `{ oemDealerCode?: string \| null, oemServiceCode?: string \| null, isAuthorizedSales?: boolean, isAuthorizedService?: boolean, expectedUpdatedAt }` | `{ siteBrand, warnings[] }` | OWNER/ADMIN; stale → `409`; row of another site → `404` |
| DELETE | `/api/sites/:siteId/brands/:id` | — | `204` | OWNER/ADMIN; row of another site → `404` |

`PATCH` semantics for both codes: property omitted (`undefined`) = unchanged; `null`, `""` or whitespace = cleared; any other string = trimmed and stored.

`warnings[]` items: `{ code: 'OEM_DEALER_CODE_SHARED' | 'OEM_SERVICE_CODE_SHARED', sites: { id, code, name }[] }`. They are computed on every read, not stored, so `GET` returns the same warnings as the save. The site names are already visible to every member through the names-only site directory (ADR-0022 §2). The site is the path parameter of an admin resource, like `GET /api/sites/:id` today; it is not an operational site filter, so ADR-0022's `400` rule for `?siteId=` filters does not apply. Contract-first per ADR-0010.

### Modified Endpoints

| Method | Route | Change Description |
|--------|-------|--------------------|
| GET | workshop order detail | Adds `serviceAuthorization: 'AUTHORIZED' \| 'NOT_AUTHORIZED' \| 'NOT_CONFIGURED' \| 'NO_MAKE'` computed from the order's persisted `site_id` and the vehicle's make |

---

## UX Compliance

- Settings → Standorte → site detail gets a section **Marken** with a table (make, Verkauf, Service, Händlernummer, Servicenummer) and an add dialog.
- Add, save and remove are registered actions (ADR-0036 registry parity); opening the dialog is a `ui-state` switch.
- Required field marker on *Marke*; a disabled *Speichern* shows its reason with `DisabledReason` (for example "Mindestens Verkauf oder Service wählen").
- One `InfoHint` next to the section heading explains what the dealer and service numbers are used for. DE/EN texts.
- Shared-code warning: the dialog closes after a successful save as usual, and the table shows a short visible line under the affected code ("Servicenummer wird bereits am Standort X verwendet"). The line comes from `GET`, so it stays after a reload and disappears once the codes differ. No toast, no icon per row and no confirmation step.
- The intake hint is one `InfoHint` next to the vehicle heading on the order page, not per row.

---

## Consumers

| Consumer | Uses | Status |
|---|---|---|
| Workshop intake hint | `is_authorized_service` | **Slice 1** |
| Warranty claim (`WarrantyClaim`) | `oem_service_code` of the order's site and the vehicle's make | Next; prefill of the dealer number on the claim |
| `CostBearerPayer` | — | Stays tenant-wide per `(cost_bearer, brand)`. A site-specific payer is a separate change |
| Letterhead / make logos per site | — | Conflicts with ADR-0024 §1 (branding belongs to the legal entity, `Brand` has no relation to it). Needs an ADR-0024 amendment first |
| OEM parts and warranty interfaces | both codes | Later, per OEM |
| Controlling (ADR-0052) | — | Uses the vehicle's brand, not `SiteBrand` |

---

## Decisions (review 2026-12-21)

- [x] Slice 1 ships with the intake hint as its first consumer, not as a standalone settings table.
- [x] 32 characters suffice (DACH OEM numbers are about 5–12 characters); codes stay strings to keep leading zeros.
- [x] All members with access to the site read the codes; only OWNER/ADMIN write them.
- [x] OEM codes are not unique; a shared code is a warning, not an error.

---

## Test Plan

- Unit: validation rules above, whitespace/empty normalization to `null`, cross-tenant FK rejection, shared-code warning computed across sites of the same brand; `PATCH` with a code omitted, `null`, `""` and whitespace.
- DB: check constraints reject `''`, `' 123'` and both flags `false`.
- API e2e: role matrix (OWNER/ADMIN write, site member reads codes, non-member `404`), stale `expectedUpdatedAt` → `409`, `PATCH`/`DELETE` with a row id from another site of the same tenant → `404` and row unchanged.
- Intake hint: authorized, not authorized, site not configured, vehicle without make.
- Web: registry parity test covers the new actions; the shared-code line is visible after the dialog closes and after a reload; DE/EN texts present.
