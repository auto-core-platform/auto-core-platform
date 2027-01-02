# Entity Deletion Policy

This document defines when deletion is allowed in Auto Core Platform.

## Principles

- Use hard delete only for clean master data that has never been used operationally.
- Use draft-only delete for transactional entities before stock/finance impact.
- Once financial, inventory, or legal history exists, deletion is blocked.
- Prefer status transitions (`CANCELLED`, `VOID`, `ARCHIVED`) over deletion for business records.

## Policy Matrix

| Entity | Delete Allowed | Rule |
|---|---|---|
| FinanceSettings | No | Singleton configuration record; never deleted. |
| LegalEntity | Deactivate preferred | Set `is_active = false` **only when every site of the entity is already inactive** (422 while any `Site.is_active`). Hard delete only when the entity has **no sites** (unused setup mistake). |
| Site | Deactivate preferred | Set `is_active = false` **only when**, under a site-row lock, remaining `StockTransfer` rows (from or to) are `COMPLETED`/`REJECTED`/`CANCELLED`; remaining site-owned documents are terminal (`WorkshopOrder` `INVOICED`; `SalesOrder` `INVOICED`/`CANCELLED`; `PurchaseOrder` `COMPLETED`; `VehiclePurchase` `RECEIVED`/`CANCELLED`; `VehicleOrder` `RECEIVED`/`CANCELLED`; `VehicleSale` `INVOICED`/`CANCELLED`); no on-hand, reserved, or in-transit qty; **and no non-`SOLD` dealer vehicle has a `vehicle_lot` at this site** (lot-only; never `VehiclePurchase.site_id`). `VehiclePurchase` `DRAFT` is a non-terminal document. 422 otherwise. Creates/receipts/transfers/moves that target the site recheck `is_active` on the same lock. Hard delete only for a pristine unused site: no transfers, no ledger history, no storage locations (except the empty system `in_transit` location, which may be removed **internally** with the site), no memberships, no bays, no parked vehicles, and no site-owned documents (workshop/sales/purchase/vehicle). Direct delete of the system transit location is forbidden. |
| SiteMembership | Yes | Hard delete allowed. If the row matches `User.active_site_id`, clear `active_site_id` atomically in the same transaction. |
| StockTransfer | No | Operational/financial movement document; use `REJECTED` / `CANCELLED` / complete via receive+return. Never hard-delete after create. |
| StockTransferLine | No direct delete | Managed by parent `StockTransfer` lifecycle. |
| StockTransferCommand | No | Durable receive/return idempotency record. Unique `(tenant_id, transfer_id, action, idempotency_key)`. Required `created_at`. Never deleted through ordinary APIs; tenant purge only. Unbounded in slice 1 — do **not** purge when the parent transfer is `COMPLETED`. A later retention spec may add a COMPLETED + N-days rule. |
| VoiceTranslationSettings | No | Singleton tenant configuration record for voice translation; update in place only. |
| CatalogProviderSettings | No | Singleton tenant configuration for identity/parts/labor adapters; update in place only. |
| CatalogOemConcern | Conditional | Hard delete when no `CatalogOemConcernMake` rows remain. |
| CatalogOemConcernMake | Yes | Hard delete allowed; that vehicle make returns to automatic aftermarket. |
| VehicleMakeAlias | Yes | Hard delete allowed. Decoder aliases are master data. |
| PartsRequisition | Draft-only | Allow only in `DRAFT`. After `ORDERED`, no hard delete. Terminal states require **at least one slice**. `COMPLETED` iff zero active **and** ≥1 `FULFILLED` (mixed `FULFILLED`+`CANCELLED` with zero active included). `CANCELLED` iff ≥1 slice and **every** slice is `CANCELLED`. Zero-slice sheets stay `DRAFT`. One `FULFILLED` plus an active slice stays `ORDERED` (or `DRAFT` if never SENT). |
| PartsRequisitionLine | No direct delete | Managed by parent requisition / reservation cancel. |
| PartsReservation | Cancel / release / fulfill | `OPEN`, `ORDERED`, or `STAGED` → `CANCELLED` via **Release** (return `quantity_staged` only, drop on-hand reserved, detach remaining SENT PO demand, keep `purchase_order_item_id`). Consume → **`FULFILLED`** when remaining commitment and staged qty are 0. DRAFT PO/item delete **cancels** the reservation (`CANCELLED`, `purchase_order_item_id` null) so line shortage reappears. Cancel of a sent PO releases the undelivered part the same way; a partly delivered slice shrinks to the delivery (`STAGED` or `FULFILLED`, stays linked). Never reverse `WORKSHOP_CONSUMPTION`. No hard delete of the reservation. |
| PurchaseOrder | Draft-only | Allow only in `DRAFT` with no received qty and no purchase invoice links. Linked reservations must be **cancelled and unlinked** in the same transaction (tasks → … → PO header lock) before header/item delete. |
| PurchaseOrderItem | Conditional | Unlinked items: existing parent-lifecycle delete. Reservation-linked: DRAFT+unreceived → cancel reservation then delete; SENT/received/staged → 409. `onDelete: Restrict` from `PartsReservation`. |
| RevenueGroup | Conditional | Allow only when no `CatalogItem` references it. |
| Brand | Conditional | Allow only when no `CatalogItem`, `Vendor.supportedBrands`, `Vehicle.make_brand_id`, `VehicleMakeAlias`, or `CatalogOemConcernMake` references it. |
| CatalogItem | Conditional | Deactivate (`deactivated_at`) is the normal path. Hard delete only when the part has no booking, stock quantity, document or order line, or other business reference (AUT-3143; otherwise 409 `CATALOG_ITEM_IN_USE`). Empty stock and valuation rows, default location, vendor article links, parts price list entries, the price history and the history from before ACP (`CatalogItemSiteHistory`, `CatalogItemMonthlyHistory`, AUT-4904) of such an unused part go with it; the delete is audited. Undo of a price list import deletes the unused parts it created, together with their history. |
| StorageLocation | Conditional (soft delete) | Allow only when no child locations and no stock exists; soft-delete via `deletedAt`. **Block** while outstanding `StockTransfer` qty references this location as **source** (including in-transit remaining) **or as frozen dest** (`dest_location_id` on a line with `shipped_qty > received_qty + returned_qty`), even if dest on-hand is already zero. **Block disable / soft-delete / hard-delete** while any non-`SOLD` dealer vehicle (`IN_STOCK`/`RESERVED`/`IN_PREP`) has `Vehicle.location_id` = this lot (move or sell first). `VehicleLot` FK is `onDelete: Restrict` (live code is `SetNull`). System `in_transit` locations: no direct delete, no disable; removed only internally when a pristine site is hard-deleted. |
| InventoryStock | No | Derived operational state; managed by ledger operations. |
| InventoryTransaction | No | Immutable audit trail; never deleted (exceeds 7-year minimum in BAO § 132 / UGB § 212; no purge). DB trigger (`inventory_transactions_immutable`) blocks `UPDATE` and `DELETE` (only test/tenant-purge `acp.allow_purge = 'on'` may delete). Mistakes are corrected only via a counter-booking (`reversal_of_transaction_id`, unique per original). Includes transfer ship/receive/return pairs (`movement_group_id`). |
| InventoryValuation | No | Derived per-legal-entity moving-average valuation (`average_unit_cost`, `valued_quantity`); maintained atomically in the same transaction as `InventoryTransaction` writes. Removed only with tenant purge. |
| InventoryRevaluation | No | Value-only booking of a supplier bill on the valuation pool (AUT-3275), with the bill as reference. Undone only by a reversal row, never updated or deleted. Removed only with tenant purge. |
| AuditLog | No | Business audit ledger record; never deleted through ordinary APIs. Actor data minimisation (AUT-2669): new rows carry `actor_user_id` only; `actor_email` is no longer written (the column stays only because the AUT-2197 hash covers it for old rows) and the actor name is resolved at read time, tenant-scoped. `ip_address` and `user_agent` are kept for forensics only (purpose: trace abuse and incident analysis) for 90 days; later they must be cleared, never the row. Clearing changes hashed columns, so it runs only through the re-chaining maintenance path of AUT-2666 (also for existing `actor_email` values; production only after sign-off by the data protection lead). Rows of already erased data subjects never carry these fields. |
| AgentActionLog | No | Append-only agent action trace ledger; no update/delete API. |
| DecisionShadowLog | No | Append-only shadow decision log; no update/delete API. |
| AgentProposal | No | Retained for audit; soft status change via rejection/approval lifecycle. Never hard-deleted through ordinary APIs; tenant-scoped purge only on tenant deletion. |
| WorkshopCommandPreset | Conditional | Soft-disable with `active = false`. Hard delete is refused while the row is referenced by a pending `workshop.booking_package` payload. |
| WorkshopCommandSession | Retention (AUT-542) | Local-only Cmd+K command replay state keyed by `(tenant_id, command_id)`. Holds normalized tokens/selections and offered choices — never the raw sentence or transcript. `expires_at` is 7 days from creation; proposing freezes the row and only ever shortens that to the proposal's own deadline. Hard-deleted in the same transaction when the linked proposal leaves `PENDING` (apply, reject, executor failure, expire), hourly by the `workshop-command-session-purge` sweep for every row past `expires_at` — including an idle tenant's — and on interpret/propose for the calling tenant. No REST delete route; tenant purge only. No rows are written to Jev/OpenRouter. |
| McpWriteCommandReceipt | No | Durable MCP write idempotency receipt for AUTO/PROPOSE tools. Unique `(tenant_id, command_id)`. Required `created_at`. Never deleted through ordinary APIs; tenant purge only. Unbounded retention until a later spec defines expiry. |
| Vendor | Conditional | Allow only when no `PurchaseOrder`, no `PurchaseInvoice`, no `VehiclePurchase`, and no `VehicleOrder` references exist. |
| Customer | Conditional | Allow only when no `SalesOrder`, `Invoice`, `WorkshopOrder`, linked `Vehicle`, `VehiclePurchase` (as seller), `VehicleSale` (as buyer), or `VehicleParty` (AUT-641). A customer referenced by a vehicle party returns 409; end the party validity instead. GDPR erasure (`POST /api/customers/:id/erase`) returns 409 `CUSTOMER_ERASE_TYRE_SETS_STORED` while a `TyreSet` of the customer is `IN_STORAGE` at any site (AUT-4169). Vehicle orders count too: a customer named by a `VehicleOrder`, or in its history after a withdrawal, cannot be deleted. Erasure returns 409 while the customer has a `VehicleOrder` that is not `RECEIVED` or `CANCELLED`; signed order PDFs are kept (AUT-4548). A `SalesDelivery` blocks the delete too, for the customer and for the invoice recipient. Erasure returns 409 while a sales order is `DELIVERED` and not invoiced yet; it clears `picked_up_by` on the customer's deliveries and the reason of their returns (AUT-4534); both stay as business records. A customer merge moves both links (AUT-4530). Erasure empties every phone number of the customer with kind and note, and clears `callback_phone` and `intake_snapshot` on all their workshop orders, without writing the numbers to the audit log (AUT-4905). Automatic audit rows of an order no longer carry both fields; the order's history of intake values and audit rows from before this change may still hold a callback number; issued PDFs and signed document snapshots stay as they are. |
| CustomerCollectionContact | No direct delete | AUT-4207: append-only log of collection calls (result, note, resubmission day). No update/delete API. GDPR Art. 17 erasure deletes the customer's rows and refuses new ones; a customer merge moves them; deleting a customer or the tenant removes them. |
| CustomerContactPoint | No direct delete | Tenant-scoped contact identities for consent evidence; managed by consent workflows. Removed only by tenant purge or retention after dependencies expire. |
| CustomerConsent | Retention-bound (AUT-589) | Append-only ledger; no update/delete API. Proof rows carry `retain_until` (withdrawal/unsubscribe + 3 calendar years) and `legal_hold`. Purge only when expired and not on hold. |
| CustomerCommunicationState | No direct delete | Controller-scoped revision fence for consent mutations; tenant purge only. |
| CustomerConsentUnsubscribeToken | Retention-bound (AUT-589) | Stores only token SHA-256 for public marketing opt-out. Kept until `retain_until`; no business delete API. |
| VehicleNovaEntry | No | AUT-4568: append-only NoVA status history (`vehicle_nova_entries`, status, day, amount, source, reason, document, user, time). Never updated or deleted through ordinary APIs; a correction is a new row. `RESTRICT` on the vehicle and the purchase. Tenant purge only. |
| Vehicle | Conditional | Customer vehicles only, `DELETE /vehicles/:id` (AUT-3642); dealer stock keeps its own lifecycle. Blocked (409, with the reason) by documents (`Invoice`, `SalesOrder`, `VehicleSale`, `VehiclePurchase`, `VehicleLedgerEntry`, `VehicleDeposit`, `VehicleNovaEntry`, legacy documents), `WorkshopOrder` or loaner entry, tyres, and history (inspection evidence AUT-533/AUT-592, `VehicleNotice`, valuations, media, listings, staff tasks, an ended or imported `VehicleParty`, `PickerlContactLog`, `VehicleArrivalCheck`, `VehicleDocument`, also a soft-deleted one). Current `MANUAL` parties, import id mappings, registration evidence and a `PickerlHiddenVehicle` entry (deleted explicitly, so it is audited) go with the vehicle, as do its `VehicleMileageEntry` readings. Otherwise decommission with a reason (`SCRAPPED`, `EXPORTED`, `SOLD`): hidden from the list, search and due lists, reversible. A retired vehicle that enters dealer stock again (purchase, trade-in, sale reversal, opening import) is active again. |
| VehicleOrder | Draft-only | Only a `DRAFT` without a document, deposit or link may be deleted (AUT-4544). No delete action exists yet; an order that is not wanted is cancelled with a reason. `CANCELLED` and `RECEIVED` orders are kept. |
| VehicleOrderOption | No direct delete | Replaced together with the parent order; removed with it. |
| VehicleOrderDateChange | No | Append-only history of the promised and expected date. Never changed or deleted; tenant purge only. |
| VehicleOrderCustomerChange | No | Append-only history of assigning, withdrawing, cancelling and reopening, with the customer ID and no name. Erasure clears its free-text reason; tenant purge only. |
| VehicleOrderDocument | No | Signed customer order PDF with version and checksum. Never overwritten or deleted, also not by GDPR erasure; tenant purge only (AUT-4548). |
| VehicleMedia | Yes (API) | Hard delete via `DELETE /vehicle-stock/:vehicleId/photos/:photoId` deletes every object key first; the row is removed only when storage delete succeeds (`ignoreNotFound` on missing keys), and listing references to the photo are removed in the same transaction. Failed uploads attempt to delete any objects already written; if that cleanup also fails, the API throws an `AggregateError` with both failures. `POST …/set-cover` and reorder are metadata-only. At most one `is_cover` per vehicle (partial unique index `vehicle_media_one_cover_per_vehicle` in SQL). `Vehicle` delete/deleteMany runs a Prisma extension that purges `tenants/{tenant_id}/vehicles/{vehicle_id}/media/` only after the vehicle row delete succeeds (GCS purge is deferred until an interactive transaction commits). Authorised tenant purge must run `npm run purge:tenant-vehicle-media --workspace=core-api -- <tenant_id>` (or `VehicleMediaService.purgeStoredObjectsForTenant`) **before** `tools/tenant-restore/purge-tenant-data.sql`, because SQL cannot delete GCS objects. No raw upload bytes are retained after processing. |
| VehicleDocument | Yes (API, undoable) | `DELETE /workshop/orders/:id/documents/:documentId` and `DELETE /vehicles/:vehicleId/documents/:documentId` (AUT-3649) only set `deleted_at` and `deleted_by_user_id`; the stored file stays, so it can be restored. Objects live under `tenants/{tenant_id}/vehicles/{vehicle_id}/media/documents/`, so the vehicle delete purge and `purge:tenant-vehicle-media` remove them with the vehicle media. A vehicle change of the order moves rows and objects to the new vehicle. Any row, also a soft-deleted one, blocks the vehicle delete. Rows cascade with the workshop order; rows added at the vehicle have none. |
| VehicleEquipmentOption | Deactivate preferred | Set `active = false`; do not hard-delete codes referenced by `VehicleEquipmentSelection`. Starter codes are seeded per tenant (AUT-566). |
| VehicleEquipmentSelection | No direct delete | Replaced atomically via `PUT /vehicle-stock/:vehicleId/equipment`; removed when parent `Vehicle` is deleted (`CASCADE`). |
| VehicleEquipmentFreeTextItem | No direct delete | Replaced atomically via `PUT /vehicle-stock/:vehicleId/equipment`; removed when parent `Vehicle` is deleted (`CASCADE`). |
| VehicleListing | Retention (AUT-567) | One row per stock purchase cycle; retained for export/removal history once a channel has been exported. Draft unexported listings may be removed in a later lifecycle slice; no public hard-delete API in AUT-567. |
| VehicleListingChannel | No direct delete | Managed with parent `VehicleListing`; per-portal export/removal state is historical. |
| VehicleListingPhoto | No direct delete | Replaced atomically via listing `PATCH` (`photo_ids`); removed when parent listing is deleted (`CASCADE`). Selected media remains pinned while referenced (`VehicleMedia` `RESTRICT`). |
| VehicleInspectionRecord | Conditional | `MANUAL` rows follow existing inspection-record rules. `EBV_IMPORTED` and `LEGACY_IMPORT` (AUT-641) projections are immutable (no PATCH/DELETE API; both return 403). |
| VehicleParty | No direct delete (AUT-641) | Time-bounded vehicle/customer relationship with history. End the validity (`PATCH /vehicles/:id/parties/:partyId`) instead of deleting; imported rows keep their `LEGACY_IMPORT` provenance and `ExternalIdMapping`. `ON DELETE RESTRICT` on tenant, vehicle and customer, so a referenced vehicle or customer cannot be deleted (customer delete returns 409). Exception: a `MANUAL` OWNER created the same day is withdrawn, not ended, when the vehicle's customer change flow replaces or clears it. Removed otherwise only with an unused vehicle (current `MANUAL` rows, AUT-3642) or by tenant purge, where the generated purge SQL deletes parties before vehicles and customers. |
| VehicleNotice | No direct delete (AUT-641) | Campaign, recall, remark, warning or service-due notice. Resolve (`DONE` / `DISMISSED`) instead of deleting; imported evidence is immutable. `ON DELETE RESTRICT` on tenant and vehicle; `resolved_workshop_order_id` is `ON DELETE SET NULL` on that column only. Created in AUT-641 only by the due-date importer (`SERVICE_DUE`, `OPEN`); the resolve workflow is AUT-642. Removed only by tenant purge, before vehicles and workshop orders. |
| InspectionSourceConnection | Deactivate preferred | Set `is_active = false` and `read_enabled = false`; revoke `secret_ref` independently. Hard delete only when no imports/results reference the connection. |
| InspectionExchangeImport | Retention-bound | Unapplied previews and rejected attempts purge after 30 days unless legal hold or unresolved `CONFLICT`. Applied imports retained with their external result. |
| InspectionReportIdentity | No direct delete | Immutable ZBD report-to-vehicle binding; retained while associated external results exist. |
| ExternalInspectionResult | No | Append-only applied evidence; corrections are new revisions, not updates. Tenant purge only. |
| InspectionExchangeEvent | No | Append-only audit correlation for imports/results. Tenant purge only. |
| InspectionCatalogueVersion | No | Immutable activated source manifest; new versions supersede activation only. Tenant purge only. |
| InspectionCatalogueEntry | No | Immutable rows for an activated catalogue version. Tenant purge only. |
| TenantInspectionCatalogueActivation | Deactivate preferred | New activation sets `deactivated_at` on prior row; history retained. |
| InspectionCatalogueImport | Retention-bound | Unapplied previews purge after 30 days unless legal hold or unresolved `CONFLICT`. Activated imports retained with their version. |
| InspectionFindingReference | No | Immutable snapshot on a workshop inspection; deleting checklist/order/site does not cascade-remove references (FK `Restrict`). |
| InspectorEvidenceRevision | No | Append-only restricted HR evidence; review corrections are new revisions. Blocks hard-delete of `Employee` and `Site` while retained (FK `Restrict`). |
| InspectionSupportEvent | No | Append-only cross-contract support audit. Tenant purge only. |
| InspectionDeviceSource | Deactivate preferred | Set `is_active = false` and `read_enabled = false`; revoke `secret_ref` independently. Hard delete only when no measurement imports/results reference the source. |
| InspectionDeviceEvidence | No direct delete | Append-only calibration/range evidence revisions; supersede by new evidence row. Tenant purge only. |
| InspectionMeasurementIdentity | No | Immutable deduplication lock for `(tenant, source_system, source_instance_id, measurement_id)`. Tenant purge only. |
| InspectionMeasurementImport | Retention-bound | Unapplied previews and rejected/quarantined attempts purge after 30 days unless legal hold or unresolved conflict. Applied imports retained with their measurement. |
| InspectionMeasurement | No | Append-only applied brake session evidence; re-tests use new measurement IDs. Tenant purge only. |
| SalesOrder | Draft-only | Allow only in `DRAFT` and only when no linked `Invoice` exists. |
| SalesOrderItem | No direct delete | Managed by parent `SalesOrder` lifecycle. |
| SalesDelivery | No | AUT-4530: numbered delivery note of a handover. No update/delete API; the order stays `DELIVERED` until it is invoiced, or becomes `CANCELLED` when all goods came back before billing (AUT-4534). Removed only with tenant purge. |
| SalesDeliveryLine | No | Prices, discount and VAT rate as frozen at the handover. Removed only with tenant purge. |
| SalesDeliveryReturn | No | AUT-4534: goods of a delivery line that came back before billing. No update/delete API; an erasure clears its free-text reason. Removed only with tenant purge. |
| SalesDeliveryStockBooking | No | Links a delivery line, and a return of it, to its immutable stock bookings. Removed only with tenant purge. |
| InvoiceDeliveryLine | No | AUT-4537: which invoice line bills which delivery line. No update/delete API; a credit note for a billing error marks it as released, its reversal clears the mark. Removed only with tenant purge. |
| SalesDeliverySequence | No | Numbering integrity record per legal entity and year; never reset or recycle consumed numbers. Removed only with tenant purge. |
| Invoice | No | Financial/legal document; use status cancellation flow. |
| Payment | No | Status transitions only; no hard delete. Tenant purge may remove rows with the tenant. |
| BankStatementImport | No | Append-only statement import summary (`file_sha256` deduplication). Raw XML is discarded after processing; rows are retained for auditability and removed only with tenant purge. |
| BankTransaction | No | Immutable imported bank statement line (`UNMATCHED` / `MATCHED` / `IGNORED`); never hard-deleted through ordinary APIs. Removed only with tenant purge. |
| FiscalReceipt | No | Immutable `request_body` and stored `response_body`; no hard delete. |
| FiscalRegister | No | No hard delete in this slice; decommission in fiskaly is a later change. |
| InvoiceItem | No direct delete | Managed by parent `Invoice` lifecycle. |
| PurchaseInvoice | Draft-only | Allow only in `DRAFT`. Posted and paid bills are financial documents; use the status lifecycle (`DRAFT`, `POSTED`, `PAID`). Deleting a draft made from a supplier e-invoice keeps the received file, which can then be used for a new draft (AUT-4302). |
| PurchaseInvoiceLine | No direct delete | Managed by parent `PurchaseInvoice` lifecycle. |
| User | No direct delete | Identity record persists for auditability; deactivate memberships instead of deleting the user. |
| TenantMember | Conditional (soft-disable preferred) | Set `is_active = false` first; hard delete only when no audit or access-history requirement remains. |
| EndedSessionLineage | Retention (AUT-937) | Session logout audit for scope-context continuity. Rows record an ended sign-in lineage per `(tenant_id, continuity_digest)` after refresh tokens are revoked at the IdP. Pruned lazily on scope-context handshake when `refresh_tokens_revoked_at` is older than the Firebase ID-token lifetime and `auth_time_seconds` is not after that revocation time. No REST delete route; removed by tenant purge or that handshake-time prune. |
| TenantApiKey | No (revoke only) | Revoke by setting `revoked_at` (idempotent, immediate). No hard delete through any API. Rows stay for the audit trail and are removed only by tenant purge (ADR-0026). |
| CustomFieldDefinition | Soft-archive (`archived = true`) | No hard delete endpoint. Archive via `PATCH /api/custom-fields/definitions/:id` (`archived: true`); archived definitions remain in the tenant's catalogue for GDPR Art. 15/30 traceability while stored values on `Customer.custom_fields`, on the `Vehicle.custom_fields` of the customer's vehicles and on the `WorkshopOrder.custom_fields` of all their workshop orders are cleared on GDPR Art. 17 erasure (`POST /api/customers/:id/erase`), whatever the personal data marker, the order's state or site (AUT-4283). A change of a vehicle's owner (an existing main contact replaced or removed, not a customer merge) clears the values of its printable fields. The audit log never stores custom field values; it may name the fields. Values frozen on issued invoices stay for the statutory retention period (ADR-0059). Removed only by tenant purge (`ON DELETE CASCADE`). |
| PlatformAdmin | No direct delete | Remove elevated claims and deactivate the record instead of deleting it. |
| Bay | Conditional (future API) | DB FK is `ON DELETE SET NULL` from `WorkshopOrder.bay_id`; if delete API is added, default to deactivation (`is_active = false`) and allow hard delete only under explicit business rules. |
| WorkshopSettings | No (removed) | Tenant singleton is replaced by per-site fields on `Site` (ADR-0022). Do not reintroduce a tenant-wide hours singleton. |
| WorkshopOpeningHour | No | Seven weekday rows **per site**; replaced by updating hours, never deleted independently. Cascade when a pristine site is hard-deleted. |
| WorkshopHoliday | Yes | Hard delete allowed (site-scoped). Not referenced by orders. Removing a holiday only changes future grid hours for that site. |
| LoanerVehicle | Conditional | Soft-disable via `active = false` preferred. Hard delete only when no `LoanerBooking` rows reference the fleet entry. |
| LoanerBooking | Status lifecycle | No hard delete. Use `CANCELLED`, `RETURNED`, or `NO_SHOW`. Hand-over/return fields are retained for audit. |
| WorkshopBookingRequest | Status lifecycle | Not deletable by users (ADR-0041 §7). Statuses `PENDING_VERIFICATION`, `HELD`, `ACCEPTED`, `REJECTED`, `EXPIRED`; only a `HELD` request with `hold_expires_at > now` occupies a bay. An accepted request is referenced by its order (`WorkshopOrder.online_booking_request_id`, `ON DELETE RESTRICT`, AUT-1153); deleting the order frees the link and the request stays `ACCEPTED`. Retention (AUT-3782, ADR-0041 §9.3) is the only removal: the daily job `online-booking-request-retention` deletes never confirmed rows 7 days after expiry and anonymises accepted, rejected and expired ones 90 days after the decision (periods: `ONLINE_BOOKING_RETENTION`). It clears the request's `notification_outbox` rows in the same transaction. A row with `retention_hold` is left. A tenant with requests from before the job only gets counts until an owner or admin approves (`tenants.booking_retention_approved_at`). |
| WorkshopBookingRequestIdempotency | No | Deleted only with the request it belongs to (retention of never confirmed requests). |
| WorkshopAltchaChallenge | Expired rows | A solved challenge row is deleted once it has expired (ADR-0041 §4.1). |
| WorkshopOrder | Conditional | Hard delete allowed only while `SCHEDULED` (planner no-show). Blocked from `INTAKE` onward unless a future cancel API is added. An order with an estimate is never hard-deleted (`ON DELETE RESTRICT`). A `WarrantyClaim` on the order also blocks hard delete (`RESTRICT`); claims cannot be filed on a `SCHEDULED` order. |
| WorkshopEstimate | Conditional | One Kostenvoranschlag per workshop order (`KV-YYYY-XXXX`). No hard-delete endpoint in v1. Retained with its order. |
| WorkshopEstimateVersion | Retention-bound | No delete endpoint. A `DRAFT` version is replaced by sending or by a later revision. `SENT` and later versions are immutable: snapshot, `snapshot_sha256` and PDF archive are written once. Only `status` moves (`SUPERSEDED`, `APPROVED`, `DECLINED`, `EXPIRED`). Removal only after `retain_until` has passed and `legal_hold` is false (ADR-0025 §10). |
| WorkshopEstimateBrandAssetReference | No direct delete | Pins the frozen logo asset of a sent version. Removed only together with its version row, so asset cleanup treats the logo as in use. |
| WorkshopEstimateApproval | No update or delete endpoint | Evidence for one decision on a sent estimate version (ADR-0025 §7). A customer link decision carries the channel LINK, the token reference, the IP address, the user agent, the typed name and the confirmations. An advisor-recorded decision (AUT-355) carries the channel PHONE, IN_PERSON or EMAIL, the recording user, the amount quoted, the customer reaction, the note and the decision time. Advisor-recorded rows never hold an IP address or a user agent. The frozen snapshot and PDF hashes are on every row. Append-only, one row per version. `ON DELETE RESTRICT` on its tenant, version and token; `ON DELETE SET NULL` on the recording user, so the audit trail keeps the actor. Kept with its version's retention and legal hold. |
| WorkshopEstimateOverrun | No delete endpoint. The notice route is the only writer after detection | Overrun state of one approved baseline (AUT-355, ADR-0025 §1). Written once, when the order first goes over the guide, with the figures at that moment. It holds the advisor's latest notice to the customer (channel, amount, reaction, note, user, time). A later notice, made when the total has moved, replaces the earlier one by a guarded update. A revised version that is approved starts a new baseline and so a new row. Each write is in the audit trail. `ON DELETE RESTRICT` on its tenant and version. Kept with its baseline version's retention and legal hold. |
| WorkshopEstimateApprovalToken | No delete endpoint | Stores only the SHA-256 of an approval token (ADR-0025 §7). Tokens expire at the version's `valid_until` and stay as evidence after that, with `ON DELETE RESTRICT` on their version. A supersession sets `invalidated_at`, and an approval sets `consumed_at`. Removed only with the retention of its version. |
| WorkshopEstimateSequence | No | Numbering counter per tenant and year. Consumed numbers are never reused or reset. |
| NotificationOutbox | Retention-bound | No delete endpoint. Rows stay with their order (`ON DELETE RESTRICT`). Message bodies are purged 90 days after creation; metadata (event, recipient address, reply-to address, sender name, status, provider id, timestamps) is kept up to 3 years (ADR-0025 §10). Erasure follows AUT-371 / AUT-374. |
| PushDevice | Ephemeral (ADR-0033) | `DELETE /api/v1/me/push/devices/:id` revokes the caller's own device (`revoked_at`, reason `USER`); another user's or tenant's device is a 404. FCM `UNREGISTERED` revokes it at send time. The daily `push-device-cleanup` job revokes devices not seen for 60 days and those of users without an active membership in the tenant, and hard-deletes rows revoked more than 30 days ago. Employee device data only; never contains customer data. |
| PushPreference | Ephemeral (ADR-0033) | Replaced by the user through `PUT /api/v1/me/push/preferences`; no delete endpoint. Removed with tenant purge. |
| LandingDemoAccessRequest | Retention-bound (AUT-547) | No delete API. Stores minimal landing-form fields with consent timestamp. Purged with tenant purge; operational retention follows notification/audit policy (typically ≤3 years metadata, bodies per outbox rules). |
| LandingDemoSignInGrant | Retention-bound (AUT-547) | Evidence of issued magic-link grants. No delete API; removed with tenant purge or when superseded (`invalidated_at`). |
| PublicRateLimitCounter | Ephemeral | Fixed-window abuse counters for public endpoints. Rows expire by `expires_at`; daily cleanup deletes expired windows. |
| WorkshopTask | Conditional | Allow only when parent `WorkshopOrder` is not `INVOICED`, no non-draft invoice exists on the order (a draft does not block; it counts as stale afterwards), no `LaborEntry` records exist for the task, and **no child line has a `PartsReservation` or inventory activity**. |
| WorkshopTaskLineItem | Soft-cancel after operational history | Hard delete forbidden once any `PartsReservation` or `InventoryTransaction` exists. Consumed > 0: leftover-release shrinks `quantity` to consumed, status `CONSUMED` (still billable). Consumed = 0: status `CANCELLED`. Keep the row so reservations retain `workshop_task_line_item_id`. `replaceTaskLineItems` must not `deleteMany` operational lines. A line referenced by a `WarrantyClaimLine` cannot be hard-deleted either: the database foreign key (`RESTRICT`) refuses the delete, so the line replacement and the task delete fail with 422 and the generic related-record message. While the claim is `DRAFT`, remove the line from the claim first; once a claim has left `DRAFT` its lines stay on the order for the audit trail. |
| WarrantyClaim | No (close instead) | Retained for the audit trail and the OEM reference. Only a `DRAFT` claim can be deleted (AUT-4228), with its documents. Status runs `DRAFT` → `SUBMITTED_EXTERNALLY` → `APPROVED` or `REJECTED` → `CLOSED`; a decision can be taken back to `SUBMITTED_EXTERNALLY` while nothing is billed, and a rejected claim filed again is closed and copied, files included (AUT-4234). `CLOSED` can be reached from every status, and it is terminal. Type, complaint, cause/correction, lines and claimed amount are editable only in `DRAFT`; external reference, decision fields and the optional "submit by" and "follow up on" days stay editable until `CLOSED`. Every change is written to the audit log. |
| WarrantyClaimDocument | Conditional (AUT-4232) | Files of a claim, each its own copy of the file. Can be added and removed until the claim is `CLOSED`; a file that was there when the claim was submitted cannot be removed. Deleting a draft claim removes its rows and stored objects; tenant and vehicle media purges cover the objects. |
| WarrantyClaimLine | Owned by claim | Added and removed only while its claim is `DRAFT`; cascades with the claim, never deleted after submission. Each line snapshots the order line (type, item number, description, quantity, unit price, net amount) when it is attached; lines that stay on the claim keep their snapshot. References `WorkshopTaskLineItem` with `RESTRICT`. A line may belong to one claim that is not `CLOSED` at a time. Cancelled part lines cannot be attached or submitted. |
| InspectionTemplate | Conditional | Cannot delete if any `WorkshopInspection` references it; deactivate or supersede it instead. |
| InspectionTemplateItem | Conditional | Cannot delete if any `WorkshopInspectionItem` references it; change future template versions instead. |
| WorkshopInspection | Conditional | Cannot delete after the parent order is completed; before completion only manager-controlled void/delete flows should be allowed. Order-level reception checklists linked to a completed `WorkshopCheckIn` cannot be mutated (AUT-563). |
| WorkshopInspectionItem | No direct delete | Managed by the parent `WorkshopInspection` lifecycle and should not be deleted independently after completion. |
| WorkshopCheckIn | Conditional | One reception check-in per workshop order (AUT-385 / AUT-555). `DRAFT` rows may expire under operational retention; `COMPLETED` evidence is immutable in v1. Parent `WorkshopOrder` hard delete is blocked while a row exists (`RESTRICT`). Tenant purge removes check-in media (`WorkshopMedia.purpose` `CHECK_IN` / `CHECK_IN_SIGNATURE`) before the check-in row. |
| WorkshopRepairOrder | Conditional | AUT-4909: the repair order the customer signs at drop-off. No delete API. A `SIGNED` row (tablet signature or uploaded scan) is a business record: content, PDF, signature and scan are immutable (database trigger), GDPR Art. 17 erasure keeps it, and `retain_until` follows the business-letter period of [ADR-0059](internal/01-ADR/2026-12-26-statutory-document-retention.md); nothing deletes it automatically. A `PRINTED` row that nobody signed is deleted by the customer's erasure. The order cannot be deleted while a row exists (`RESTRICT`). Otherwise removed only with tenant purge. |
| RepairOrderTermsVersion | No | AUT-4909: a legal entity's own repair order terms, insert-only; saving creates a new version. Signed documents keep the text in their own snapshot. Removed only with tenant purge. |
| WorkshopOrder repair order waiver | Cleared on erasure | AUT-4909: `repair_order_waiver_reason` is free text on why work went ahead without a signature; the customer's GDPR erasure clears it. It is never copied into the audit log, and the order history reads it from this column. Who recorded it and when stay. |
| WorkshopMedia | Conditional | Cannot delete after the parent order is completed; before completion, only failed or unattached media may be removed by mechanics, otherwise manager-only. Check-in evidence uses `purpose` `CHECK_IN` or `CHECK_IN_SIGNATURE` with optional `check_in_id`; mechanic finding queries ignore those purposes (AUT-538 unchanged). |
| WorkshopVoiceNoteDraft | No direct delete | Immutable audit-support record for voice-note transcription/translation acceptance history; status transitions (`PENDING` -> `ACCEPTED`) only. Records may be removed only by parent `WorkshopTask` cascade deletion. |
| VoiceNoteRateLimit | No API delete | Ephemeral per-mechanic voice-note upload counter. Rows expire by TTL window and cascade-delete with `Tenant` or `Employee`. |
| LaborEntry | No | Immutable audit trail of mechanic time intervals; never hard-deleted through the API. The nightly close-out job may set `ended_at` and `pause_reason = AUTO_SHIFT_CLOSE` on open entries, but does not delete records. |
| InvoiceSequence | No | Numbering integrity record; never deleted. |
| VehiclePurchase | Draft-only | Allow only in `DRAFT` with no `VehicleLedgerEntry` and `status != RECEIVED`. Received purchases are financial/stock history. A `TRADE_IN` purchase (AUT-443) is owned by its `VehicleSale`: it is created, edited and removed only through the sale's trade-in endpoints while the sale is `DRAFT`; cancel and generic delete/patch are refused, and `VehicleSale.trade_in_purchase_id` is a `RESTRICT` foreign key. |
| VehicleSale | Draft-only | Allow only in `DRAFT` with no linked `Invoice`. Invoiced sales are financial documents. A draft sale may hold one trade-in (`trade_in_purchase_id`); removing it unlinks the sale first and then deletes the draft trade-in purchase. |
| VehicleLedgerEntry | No | Immutable vehicle cost/movement audit trail; never deleted through ordinary APIs. |
| LaborCategory | Conditional | Allow only when no `LaborOperation` references it, no child categories exist, and it is not `CatalogProviderSettings.default_labor_category_id`. `WorkshopTaskLineItem.labor_category_id` uses `ON DELETE SET NULL` (hourly/cost rates are snapshotted on the line). |
| LaborOperation | Soft-delete only | Set `is_active = false`; hard delete is not allowed through the API. |
| Employee | Soft-disable preferred | Set `is_active = false`. Hard delete returns `409` if `WorkshopOrder.mechanic_id`, work records (`WorkshopTask`, `WorkshopMedia`, `WorkshopVoiceNoteDraft`, `LaborEntry`), HR records (`AttendanceEvent`, `AttendanceCorrectionRequest`, `LeaveRequest`, `EmployeeLeaveBalance`), or retained `InspectorEvidenceRevision` rows reference this employee. `EmployeeWorkSchedule` rows cascade on employee hard-delete — not a separate 409 reason. |
| EmployeeProductivity | No API delete | Effective-dated productive share per employee (AUT-3943); same date overwrites. Rows cascade on employee hard-delete or tenant purge. |
| EmployeeWorkSchedule | No API delete | Versioned expected work pattern per employee. Correct times via PATCH; add versions via POST. Rows cascade on employee hard-delete or tenant purge. Parent PATCH is audited. |
| EmployeeWorkScheduleDay | No direct delete | Seven weekday rows per schedule version; managed by parent `EmployeeWorkSchedule` lifecycle. Cascade with parent schedule. |
| EmployeeLeaveBalance | No API delete | Update allowance/carryover through the leave-balance API. Rows are removed only during tenant purge. |
| LeaveRequest | Soft-cancel | Set `status = CANCELLED`; no hard-delete API. |
| AttendanceCorrectionRequest | No delete | Employee requests for a wrong or forgotten punch; the decision (`status`, actor, note) stays on the row. |
| AttendanceEvent | No delete | Immutable attendance log; corrections are additional events. |
| Bay | Soft-disable preferred | Set `is_active = false`. Hard delete blocked if `WorkshopOrder.bay_id` references this bay. |
| TyreSet | Conditional | Hard delete only when no `TyreSetEvent` exists (FK RESTRICT; otherwise 409 — record a dispose event instead). Not inventory — no ledger impact. |
| TyreSetEvent | No | Append-only storage ledger; never updated or deleted through the API. |
| TyreSetDisposal | No | Consent record of a disposal; closed by state, never deleted through the API. Removed only during tenant purge. |
| TyreSetDocument | No | Consent document or disposer's proof; no delete API. Removed only during tenant purge. |
| TyreStorageSettings | No | Tenant singleton; update in place only. |
| VendorArticle | Conditional / Hard delete allowed | Hard delete allowed; mapping between vendor article and catalog item. Unlinking vendor article does not affect catalog item or historical documents. |
| MarginRule | Soft-disable preferred | Soft-disable via `is_active = false` preferred. Hard delete allowed if unused. |
| PartsPriceGroup, PartsGroup, PartsPriceList | No delete API | Groups are deactivated (`is_active = false`). Customers, payers, parts and rules reference them with restrictive FKs. Removed only during tenant purge. |
| PartsPriceRule, PartsPriceListItem | Replaced with their parent | Saving or importing a group replaces its rule list; an import updates list prices. Document lines keep the price, group code and rule id they were priced with. |
| CatalogPriceHistory | No | Immutable price audit trail; never deleted through ordinary APIs, except together with a never used `CatalogItem` (AUT-3143). |

## AUT-802 — Tyre measurement evidence

Approved T1 rules for [Tyre measurement](internal/02-Feature-Specs/Workshop/tyre-measurement.md). These supplement the matrix when the evidence models are introduced.

| Entity | Delete Allowed | Rule |
|---|---|---|
| TyreMeasurement | No | Append-only evidence; no update/delete API. Corrections append a new measurement. Raw readings, capture context, author display and evaluation snapshots remain frozen; reads never recompute them. |
| TyreWheelReading | No | Retained relational per-wheel evidence with its measurement; no independent update/delete API and no parent-delete cascade. Referenced photos are pinned with restrictive FKs. |

- Restrictive FKs protect referenced tenant/site, vehicle, workshop order, check-in and tyre-set event parents. A referenced parent cannot be deleted even if its ordinary lifecycle would otherwise allow it; this includes a scheduled order or expiring draft check-in.
- Referenced `WorkshopMedia` rows and image objects must not be deleted while wheel evidence exists. T1 references only existing image `CHECK_IN` media attached to the matching check-in/order; no order-without-check-in or hotel photo attachment. Any media cleanup must respect the pin before deleting stored bytes.
- `measured_by` is a nullable `User` FK with `ON DELETE SET NULL`; the immutable author display snapshot survives. There is no `TenantMember` FK. This does not introduce a user-delete API or change membership lifecycle rules.
- Existing retarget helpers stay unchanged. Composite FK restrictions alone prevent parent changes that would invalidate evidence bindings; measurements are never automatically reattached or rewritten.
- T1 introduces no expiry, historical backfill or purge workflow. Any separately authorized purge must remove wheel readings and measurements before their protected media/parents; ordinary APIs cannot use purge as a deletion exception.

## AUT-1139 — Einlagerungsschein (tyre storage receipt)

- The frozen receipt PDF (`tyre_set_events.receipt_pdf_*`) and the optional signature image (`signature_storage_key`, PNG only, no stroke data) live in the PDF bucket under `tyre-receipts/{tenant}/{event}/`. They are not WorkshopMedia.
- Retention: storage duration plus 3 years after pickup (CHECK_OUT) or contract end (Memo 17 §9.5; stated to the customer in the receipt GDPR notice, L5).
- Keep longer while a dispute flag is set or the receipt is linked to an invoice file.
- Receipt rows are immutable after the first generate; a later signature needs a new CHECK_IN event.
- A purge job is a follow-up; the existing deletion machinery does not cover these objects yet. Signatures replaced before the freeze leave unreferenced `signature-<sha>.png` objects that the purge must also cover.
- Rollout: receipts stay off until `TYRE_STORAGE_RECEIPT_LEGAL_VERSION=tyre-storage-receipt-v1.0` is set on **both** the API and the PDF worker (fail closed), after the AUT-1133 lawyer review.

## ADR-0026 — Tenant API keys (AUT-411)

- `TenantApiKey` is never hard-deleted through an API. Revocation sets `revoked_at` and takes effect on the next request. Expiry is a time-based state (`expires_at`), not a deletion.
- Revocation is the only lifecycle exit. A revoked row keeps its `secret_hash` so the audit history stays verifiable. The hash is never returned by any API.
- `AgentActionLog` rows that carry an `api_key_id` are business audit records. They are never deleted through ordinary APIs.
- Tenant purge removes `tenant_api_keys` (generated purge SQL, `tools/tenant-restore/`).

## ADR-0023 — Legal invoicing and accounting export

The following are the **accepted policy baseline** from [ADR-0023](internal/01-ADR/2026-09-20-legal-invoicing-and-accounting-export.md) (Product Owner acceptance 2026-09-20). They are not claims about current API enforcement until implementation ships. Existing policy above continues to describe current entities until that rollout.

| Entity | Planned delete support | Rule |
|---|---|---|
| LegalEntity | Conditional | Preserve existing site guards; additionally block hard deletion while Invoice, CreditNote, AccountingExport, Payment, FiscalReceipt, FiscalRegister, or a used accounting profile references it. |
| Invoice (version 2) | No | No status-only cancellation as a financial reversal. Issue a separate numbered credit; retain original snapshot, number and fiscal status. |
| CreditNote | No | DRAFT may transition to VOID without a number. FINALIZED and VOID are retained; no hard-delete endpoint. |
| CreditNoteItem | Draft-parent edits only | Draft line replacement allowed; finalized/void lines retained. No independent deletion endpoint. |
| CreditNoteSequence | No | Numbering integrity record; never reset/recycle consumed numbers or delete through ordinary APIs. |
| E-invoice original, hybrid, inbound receipt and validation evidence (proposed under [ADR-0054](internal/01-ADR/2026-12-22-structured-e-invoicing.md)) | No ordinary delete | Retain exact generations, digests, reports and owner links under the approved retention schedule and legal holds. Cancellation, customer erasure and purchase draft deletion cannot cascade into evidence. Restrict expiry to an audited retention job after hold and deadline checks. |
| E-invoice private staging (`e_invoice_stages`, AUT-4295, with its `EInvoiceDocument`, `EInvoiceValidation` and `EInvoiceDispatch` rows; invoices and, since AUT-4296, credit notes) | Verified cleanup only | Only the `e-invoice-publication` job removes a staging copy, and only its bytes row. It removes it after the publication state is `READY` and a read of each recorded object generation confirms the committed SHA-256 of the complete required set (XRechnung: XML; ZUGFeRD: XML and hybrid). A partial pair, a failed or missing verification, `RETRYABLE` and `QUARANTINED` keep the sole copy. An upload acknowledgement or age alone is insufficient. Document, validation and outbox rows are never deleted by this job. |
| E-invoice archive objects and `e_invoice_artifacts` (AUT-4299) | No | Create-only private objects under `e-invoices/{tenant}/{document}/` in the PDF bucket, written with `ifGenerationMatch: 0`, with one artifact row per kind (bucket, key, generation, SHA-256, profile, version, validation). No update or delete path exists. Retain at least for the statutory invoice period (§ 14b UStG: 8 years; longer where other law or the approved seller schedule requires), counted from the end of the issue year. No automatic expiry is implemented. A legal hold, an open tax audit or a `QUARANTINED` publication blocks any removal; an audited retention job needs its own approval. `scripts/apply-gcs-lifecycle.ts` (`gcs:lifecycle`) no longer deletes archived objects by age ([ADR-0059](internal/01-ADR/2026-12-26-statutory-document-retention.md)). A bucket that still has the old 2555-day rule needs the script run again before structured issuing is activated. |
| E-invoice delivery rows (`EInvoiceDispatch` with `operation = EMAIL`) and `e_invoice_channel_approvals` (AUT-4300) | No | Evidence of who received which archived invoice and which approval allowed it. A delivery row holds the customer reference, the request digest, the requesting user and the provider reference, never an address or a document. An approval holds seller, profile, channel, release, evidence reference and approver. No delete path exists; both follow the retention of the invoice archive above. |
| Received supplier e-invoices: `supplier_e_invoice_receipts`, `supplier_e_invoice_validations` and their objects (AUT-4301) | No | Create-only private objects under `supplier-e-invoices/{tenant}/{company}/{sha256}/` in the PDF bucket: the uploaded file and, for a PDF, the XML taken out of it. The receipt holds digest, generation, uploader and findings; each finished validator run is one append-only row. No update of the bytes and no delete path exists, also not for files without an e-invoice, with findings, or repeated uploads (these add no object). The purchase bill refers to its receipt with `ON DELETE RESTRICT`; deleting, returning or cancelling the bill never removes the receipt (AUT-4302). Retain for the statutory period of incoming invoices; no automatic expiry is implemented. |
| LegalEntityAccountingProfile | No after use | Versioned updates; no ordinary delete endpoint once used. Frozen document/run allocations survive profile changes. |
| AccountingExport | No | Retain exact bytes, manifest, frozen profile, checksum and actor/time. No ordinary delete endpoint or short TTL. |

Retention and tenant-purge exceptions require a separate approved policy; this baseline authorizes no historical deletion or snapshot repair.

## AUT-536 — Domain event store

- `domain_events` has no delete endpoint. Each row is written in the same transaction as the committed domain change it records.
- `occurrence_key` is unique per tenant, so one business occurrence yields at most one row. Consumers deduplicate replays by `event_id` (`id`).
- The agent feed orders rows by monotonic `sequence`, not `occurred_at` alone. Cursors are versioned and tenant-scoped.
- Rows are retained for orchestration replay and audit; they follow tenant purge (SQL generator includes the table). No message bodies or customer tokens are stored in the envelope.

## AUT-544 — Domain event consumers (estimate decided internal notice)

- `domain_event_consumer_progress` and `domain_event_consumer_deliveries` have no delete endpoint. Progress and delivery rows follow tenant purge (SQL generator includes both tables).
- `domain_event_consumer_deliveries` is unique per `(tenant_id, consumer_key, domain_event_id)` so a replay cannot create a second internal notice for the same committed event.
- Delivery rows reference `domain_events` with `ON DELETE RESTRICT`; consumer progress is reset only through tenant purge, not through ordinary APIs.

## ADR-0025 / AUT-356 — Notification outbox

- `notification_outbox` has no delete endpoint. Each row is written in the same transaction as the state change it announces, and its foreign key to `workshop_orders` is `ON DELETE RESTRICT`, so an order with notifications cannot be hard-deleted.
- Rows are never deleted to free space. The message body is cleared 90 days after creation, once the row is in a terminal state; the job ships with the sender worker (AUT-356 phase 2). The row keeps its subject, rendered-body hash, recipient address, provider message id and timestamps.
- The tenant purge SQL in `tools/tenant-restore/` deletes outbox rows before orders.
- Erasure after a data-subject request (AUT-371 / AUT-374) restricts access until retention ends. That job is not part of AUT-356.

## ADR-0025 / AUT-354 — Workshop estimates (Kostenvoranschlag)

Retention follows ADR-0025 §2 and §10 as implemented in AUT-354:

- `workshop_estimates` and `workshop_estimate_versions` have no delete endpoint. Their foreign keys to `workshop_orders` are `ON DELETE RESTRICT`.
- At send, a version's snapshot, `snapshot_sha256`, `legal_text_sha256` and PDF archive are written once. They are never rewritten, and a sent PDF is never re-rendered.
- `retain_until` is set at send to 31 December of the document year + 3. When the linked order is invoiced, it moves to 31 December of the document year + 7, in the same transaction as the `INVOICED` status change. It never shortens.
- `legal_hold` blocks any future erasure or cleanup job. Erasure after a data-subject request (AUT-371 / AUT-374) restricts access until `retain_until` and then deletes or anonymises. That job is not part of AUT-354.

## ADR-0024 / AUT-318 — Document branding rules

ADR-0024 is accepted; the following detailed lifecycle rules are the **approved baseline from the [AUT-318 feature spec](internal/02-Feature-Specs/Finance/document-branding-and-letterhead.md)** (Dejan Dosenovic, Product Owner, 2026-09-27). They are not claims about current API enforcement until implementation ships.

| Entity | Planned delete support | Rule |
|---|---|---|
| DocumentBrandProfile | Reset / discard draft | Reset confirms a new ACP-default revision; discard removes only the draft. No public hard-delete endpoint. Issued snapshots and referenced assets remain intact. |
| DocumentBrandAsset | Conditional cleanup | Never delete while referenced by an active/draft profile, unexpired proposal/active extraction or committed invoice. Only a retained `InvoiceBrandAssetReference` protects a logo's exact object generation for the invoice's lifetime; profile references block cleanup while the profile points to the asset. READY logos retain a 7-day grace period, and their cleanup stays disabled until AUT-323 reference enforcement is deployed and enabled. Quarantined/rejected uploads expire after 24 hours and are the only asset class cleaned by AUT-322. READY source uploads carry a 30-day retention date but cleanup stays disabled until AUT-324 extraction references exist. Cleanup locks entity/assets, rechecks every reference (including committed invoice references, even on a retry for an already-`DELETING` asset), marks `DELETING`, deletes only the exact unreferenced object generation, then retains a metadata tombstone. |
| DocumentBrandExtraction | Discard / expire payload | Discard never changes active branding. Expire source/proposal payloads after 30 days once jobs are terminal; retain safe metadata for audit. Referenced logo assets follow their own retention guards. |
| InvoiceBrandAssetReference | No | Retained with the committed invoice; no ordinary delete endpoint or short TTL. |
| Branded invoice PDF | No overwrite/delete | Publish once; retain exact archive generation/bytes. Archive objects are excluded from short bucket lifecycle deletion. Profile reset, asset cleanup and task retry cannot overwrite or remove them. |
| LegalEntity | Existing guards plus branding retention | Preserve current site/finance guards. Retained branding history blocks hard deletion; only unused, unprotected branding setup can be removed with an otherwise deletable entity. |

Active-reference changes, invoice commitment and cleanup serialize on the legal entity before child rows. Cleanup must not race a first profile or invoice reference. A relational FK is not a cleanup guard by itself: cleanup rechecks committed references under the entity lock before marking an asset `DELETING` and again on retries before deleting the exact GCS generation. Do not apply short GCS lifecycle rules to retained logo generations or invoice archives. These rules grant no tenant-purge or fiscal-retention exception.

## AUT-537 — Registration document intake

| Entity | Delete | Rule |
|---|---|---|
| `RegistrationDocumentIntake` | Before `APPLIED` | Hard delete the row and page objects from `UPLOADED`, `QUEUED`, `RUNNING`, `FAILED`, `ABORTED`, and `AWAITING_REVIEW` |
| `RegistrationDocumentIntake` | `APPLIED` | Refuse. Row is audit. Page bytes removed by the byte-purge outbox job |
| `RegistrationIntakeBytePurge` | With intake | Keep row after `processed_at`. Tenant purge deletes object prefix `registration-intakes/{tenantId}/` first, then outbox rows, then intakes |
| `Customer` | Existing | Applied intake does not block delete. `CustomerService.remove` clears holder evidence on linked applied intakes in the same transaction |
| `Vehicle` | Existing | `clearRegistrationEvidenceForVehicle` clears holder evidence when a vehicle delete endpoint runs |
| `Vehicle.national_code` | n/a | Follows vehicle delete rules |

## AUT-527 — Vehicle valuation snapshots

These rules apply when `VehicleValuationSnapshot` exists. This spec PR does not create the table. AUT-551 does.

| Entity | Delete | Rule |
|---|---|---|
| `VehicleValuationSnapshot` | No standalone route | Append-only decision record. No update and no public delete. A new quote is a new row |
| `VehicleValuationSnapshot` | With `Vehicle` | `onDelete: Cascade` only through a vehicle delete that the existing vehicle rule already allows. Vehicle delete stays blocked while a purchase, sale, workshop order, sales order, invoice, ledger entry, or loaner fleet entry exists, so a snapshot cited by that commercial history is not removed early |
| Tenant purge | With the tenant | Delete snapshot rows with the tenant's vehicles. Do not keep a reusable valuation catalog after the tenant is gone |

The snapshot does not reference `VehiclePurchase` or `VehicleSale`, because this feature does not write those prices.

## ADR-0039 — Server-side saved views (AUT-885)

These rules are defined by [ADR-0039](internal/01-ADR/2026-11-09-server-side-saved-views.md). This documentation change creates no tables or endpoints; the rules apply when the schema ships.

| Entity | Delete | Rule |
|---|---|---|
| `saved_views` (PERSONAL) | Owner | Hard delete by the row's `owner_user_id` only. Membership removal deletes the member's PERSONAL rows in the removal transaction. |
| `saved_views` (TENANT) | Authorized manager | Hard delete and unshare (non-null owner) only with `views.shared.manage`. Unshare returns **403** while the row owner is inactive (ADR-0039 §16). Copy from TENANT with non-null owner uses §7 (`list_path` read). Orphan TENANT rows: managers may edit or hard-delete in place; unshare forbidden; **claim** only (ADR-0039 §17) requires `list_path` read and `views.shared.manage`, copies into the caller’s PERSONAL views, leaves the TENANT row orphaned. |
| `saved_views` | Tenant purge | Cascade delete all rows with the tenant. |
| `saved_view_imports` | No | One marker per `(tenant_id, user_id)`; retained across membership removal so rejoin cannot re-import. Removed only on tenant purge (cascade). |

## ADR-0034 — Custom tenant roles

These rules are defined by [ADR-0034](internal/01-ADR/2026-11-02-custom-tenant-roles.md). The tables hold the authorization data (ADR-0034 phase 3), the management endpoints do not exist yet; the rules become enforced requirements with the corresponding implementation.

| Entity | Delete | Rule |
|---|---|---|
| `TenantRole` | Archive only | Set `is_active = false` under a version check. Block while assignments exist; protected system roles cannot be archived. Retain the row for audit/proposal history. No ordinary hard-delete endpoint. |
| `TenantMemberRoleAssignment` | Authorized revocation | Remove only through the versioned member-assignment operation, with current management authorization and immutable before/after audit. No independent delete endpoint. Archived roles cannot be assigned. An assignment bound to a site (AUT-4917) goes with a hard delete of that site, which is possible only without any membership there; it stays, without effect, when a membership ends. |
| `TenantMember` owner protection | Extends existing rule | Disable/delete and ownership transfer must preserve at least one active, non-demo owner with protected administration rights. Serialize concurrent authorization changes with the shared per-tenant `pg_advisory_xact_lock` on the same transaction connection, released automatically on commit/rollback; do not lock the tenant row for authorization serialization. Role edits cannot remove the OWNER flag. |

Pending role proposals become non-applicable when their expected role or member authorization versions change. Archive/revocation must not delete retained audit or proposal evidence. Tenant purge follows the existing authorized purge and retention rules; this ADR grants no exception.

## UI Contract

- Show row context `Delete` only for entities with delete support.
- Where delete is state-dependent (for example `PurchaseOrder`, `SalesOrder`, `PurchaseInvoice`), hide the action when clearly disallowed.
- Always rely on backend as source of truth and surface API error messages.

## References

- ADR-0005: Deletion Policy Enforcement
- ADR-0013: Row-Level Multi-Tenancy & Tenant Isolation
- ADR-0015: Audit Tracing and Operational Logging — AuditLog ledger immutability
- ADR-0021 / Vehicle Intelligence spec — LaborCategory default, Brand vehicle-make refs, PartsReservation **release**
- ADR-0022 / Multi-Location spec — `LegalEntity`, `Site`, `SiteMembership`, `StockTransfer`, `StockTransferCommand`; site-owned documents; system `in_transit` locations; site/entity deactivation guards

