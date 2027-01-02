/**
 * Shared permission and status gating predicates used by both registry action definitions
 * and page/row-behaviour components. Each mirrors the permission the backend operation requires;
 * backend authorization remains authoritative.
 */

import type { SalesOrder } from '@/api/types'
import { can, canAny, hasNoAccess, isMechanicProfile, type Access } from '@/access/access'
import { isSalesQuoteStatus } from '@/lib/sales-quote-status'

/** Work order and appointment creation (Cmd+K, phone Create button). Mechanics (TECH) stay in the mechanic shell. */
export function canCreateWorkshopEntry(access: Access | null | undefined): boolean {
  return can(access, 'workshop.order.create')
}

/** New task or callback (header buttons, record cards, Cmd+K, phone Create button). */
export function canCreateStaffTask(access: Access | null | undefined): boolean {
  return can(access, 'task.create')
}

/**
 * Command mode in Cmd+K mirrors the roles the command API accepts for interpret
 * (OWNER/ADMIN/SALES). Techs and demo members keep the plain palette.
 */
export function canUseWorkshopCommand(access: Access | null | undefined): boolean {
  return can(access, 'workshop.command.interpret')
}

/**
 * Proposing and applying workshop command booking packages requires supervisor write access (OWNER/ADMIN),
 * matching the backend PROPOSE_ROLES in WorkshopCommandService.
 */
export function canApplyWorkshopCommand(access: Access | null | undefined): boolean {
  return can(access, 'workshop.command.propose')
}

/** Setting a bill-to customer or a workshop order bill-to: whoever may update customers (TECH gets 403 from the API). */
export function canEditBillTo(access: Access | null | undefined): boolean {
  return can(access, 'customer.update')
}

export function canOpenCustomer(access: Access | null | undefined): boolean {
  return isSignedInMember(access)
}

/**
 * Controls the UI showed to every signed-in member before AUT-866 (the server still decides per request):
 * a loaded answer that grants something, whatever the permission set.
 */
function isSignedInMember(access: Access | null | undefined): boolean {
  return Boolean(access?.ready) && !hasNoAccess(access)
}

/** Mirrors backend `customer.note.read` / `customer.note.manage` (OWNER, ADMIN, SALES; excludes ACCOUNTING, TECH, DEMO). */
export function canReadCustomerNotes(access: Access | null | undefined): boolean {
  return can(access, 'customer.note.read')
}

export function canManageCustomerNotes(access: Access | null | undefined): boolean {
  return can(access, 'customer.note.manage')
}

export function canLiftCustomerLegacyRestriction(access: Access | null | undefined): boolean {
  return can(access, 'customer.update') && can(access, 'invoice.issue')
}

/** Mirrors backend `customer.delete`: the list row, peek and Cmd+K delete (AUT-2826). */
export function canDeleteCustomerFromList(access: Access | null | undefined): boolean {
  return can(access, 'customer.delete')
}

/** Mirrors backend `customer.create`: "new customer" button, empty state, dialog and Cmd+K (AUT-2826). */
export function canCreateCustomer(access: Access | null | undefined): boolean {
  return can(access, 'customer.create')
}

/** Mirrors backend `customer.update`: without it the customer file shows its fields as text (AUT-2826). */
export function canUpdateCustomer(access: Access | null | undefined): boolean {
  return can(access, 'customer.update')
}

/** Mirrors backend `CustomerMergeController`: a merge removes one record, so it needs `customer.delete`. */
export function canMergeCustomers(access: Access | null | undefined): boolean {
  return can(access, 'customer.delete')
}

/** Mirrors backend `sales.order.create`: reading orders alone offers no "new order" entry (AUT-1615). */
export function canCreateSalesOrder(access: Access | null | undefined): boolean {
  return can(access, 'sales.order.create')
}

/** Mirrors backend `sales.order.invoice`: creating or opening the invoice draft from an order (AUT-1615). */
export function canInvoiceSalesOrder(access: Access | null | undefined): boolean {
  return can(access, 'sales.order.invoice')
}

/** Mirrors backend `sales.order.read`: a reader may print a quote. */
export function canReadSalesOrder(access: Access | null | undefined): boolean {
  return can(access, 'sales.order.read')
}

/** Mirrors backend `sales.order.delete` (BACK_OFFICE: OWNER, ADMIN, SALES). */
export function canDeleteSalesOrder(access: Access | null | undefined): boolean {
  return can(access, 'sales.order.delete')
}

export function isSalesOrderDraftDeletable(
  order: Pick<SalesOrder, 'status' | 'invoice'>,
): boolean {
  return order.status === 'DRAFT' && !order.invoice
}

/** An order without an invoice can be cancelled, from the draft until the invoice (AUT-3360) or the handover. */
export function isSalesOrderCancellable(
  order: Pick<SalesOrder, 'status' | 'invoice'>,
): boolean {
  return !isSalesOrderIssued(order) && order.status !== 'CANCELLED' && !isSalesQuoteStatus(order.status) && !order.invoice
}

/** Mirrors backend `sales.order.update` (OWNER, ADMIN, SALES): resetting picking edits the order's stock. */
export function canUpdateSalesOrder(access: Access | null | undefined): boolean {
  return can(access, 'sales.order.update')
}

/** True while at least one line still holds picked stock on the pick location. */
export function hasSalesOrderPicks(order: Pick<SalesOrder, 'status' | 'items'>): boolean {
  return !['INVOICED', 'DELIVERED', 'CANCELLED'].includes(order.status) && !isSalesQuoteStatus(order.status) && order.items.some((item) => Number(item.picked_quantity ?? 0) > 0)
}

/** The invoice is issued (a draft does not count) or the goods are handed over: picking is over and the picked column says nothing. */
export function isSalesOrderIssued(order: Pick<SalesOrder, 'status' | 'invoice'>): boolean {
  return order.status === 'INVOICED' || order.status === 'DELIVERED' || Boolean(order.invoice && order.invoice.status !== 'DRAFT')
}

/** Quotes and cancelled orders have nothing to set aside, issued ones have handed it over: no picked column. */
export function hasPickedColumn(order: Pick<SalesOrder, 'status' | 'invoice'>): boolean {
  return order.status !== 'CANCELLED' && !isSalesQuoteStatus(order.status) && !isSalesOrderIssued(order)
}

/** An article line that still has parts to set aside. Without `picked_quantity` (list rows) nothing is offered. */
export function isSalesLinePickable(item: SalesOrder['items'][number]): boolean {
  return (
    Boolean(item.catalog_item_id) &&
    item.picked_quantity != null &&
    Number(item.picked_quantity) < Number(item.quantity)
  )
}

export function hasSalesOrderOpenPicks(order: Pick<SalesOrder, 'status' | 'invoice' | 'items'>): boolean {
  return hasPickedColumn(order) && order.items.some(isSalesLinePickable)
}

/** Mirrors the backend `assertCanMutateInventoryStock`: only OWNER/ADMIN edit catalog items (the server still decides per record). */
export function canEditInventoryItems(access: Access | null | undefined): boolean {
  return can(access, 'stock.item.update')
}

/** Mirrors the backend `stock.receive` permission (opening stock on create; the server still decides per request). */
export function canReceiveInventoryStock(access: Access | null | undefined): boolean {
  return can(access, 'stock.receive')
}

/** Mirrors the backend `stock.move` permission (OWNER, ADMIN, SALES; the server still decides per request). */
export function canMoveStock(access: Access | null | undefined): boolean {
  return can(access, 'stock.move')
}

/** Mirrors the backend `vehicle.create` permission (the server still decides per request). */
export function canCreateVehicle(access: Access | null | undefined): boolean {
  return can(access, 'vehicle.create')
}

/** Mirrors the backend `vehicle.identity.resolve` permission (VIN lookup and fetching vehicle data). */
export function canResolveVehicleIdentity(access: Access | null | undefined): boolean {
  return can(access, 'vehicle.identity.resolve')
}

/** Mirrors the backend `registration_intake.create` permission (registration certificate upload). */
export function canUploadRegistrationDocument(access: Access | null | undefined): boolean {
  return can(access, 'registration_intake.create')
}

/** Mirrors the backend `vehicle.read` permission (list and detail; the server still decides per request). */
export function canOpenVehicle(access: Access | null | undefined): boolean {
  return can(access, 'vehicle.read')
}

/** Mirrors the backend `vehicle.update` permission (the server still decides per request). */
export function canEditVehicle(access: Access | null | undefined): boolean {
  return can(access, 'vehicle.update')
}

/** Retiring and reactivating a vehicle (AUT-3642). */
export function canDecommissionVehicle(access: Access | null | undefined): boolean {
  return can(access, 'vehicle.decommission')
}

export function canDeleteVehicle(access: Access | null | undefined): boolean {
  return can(access, 'vehicle.delete')
}

/** Same roles as the estimate card on the work order (canManageWorkshopEstimates). */
export function canOpenEstimate(access: Access | null | undefined): boolean {
  return can(access, 'workshop.estimate.read')
}

/** Mirrors the backend `workshop.ready_email.resend` permission, which guards the ready notice actions (AUT-2028). */
export function canActOnReadyEmail(access: Access | null | undefined): boolean {
  return can(access, 'workshop.ready_email.resend')
}

/** Mirrors backend `workshop.order.update`: changing an order's date or times (AUT-2406). */
export function canUpdateWorkshopOrder(access: Access | null | undefined): boolean {
  return can(access, 'workshop.order.update')
}

/** Mirrors backend `workshop.order.invoice`: creating the invoice draft from a work order (AUT-2406). */
export function canInvoiceWorkshopOrder(access: Access | null | undefined): boolean {
  return can(access, 'workshop.order.invoice')
}

/** Mirrors backend `inspection.measurement.import`: importing a brake measurement (AUT-2406). */
export function canImportWorkshopMeasurement(access: Access | null | undefined): boolean {
  return can(access, 'inspection.measurement.import')
}

/**
 * Brake measurements and device sources are read by roles the catalogue knows
 * (`inspection.measurement.read`) and by the mechanic profile, which the API admits by role (AUT-2406).
 */
export function canReadWorkshopMeasurements(access: Access | null | undefined): boolean {
  return can(access, 'inspection.measurement.read') || isMechanicProfile(access)
}

/** Mirrors backend `GET /tyre-sets/by-vehicle` (`tyre.set.read`, also open to the mechanic profile) (AUT-2406). */
export function canReadTyreSetsByVehicle(access: Access | null | undefined): boolean {
  return can(access, 'tyre.set.read') || isMechanicProfile(access)
}

/**
 * The tyre measurements of an order: the API serves them to the tyre storage roles only (`assertTyreStorageRead`),
 * although the operation table lists every role (AUT-3896).
 */
export function canReadOrderTyreMeasurements(access: Access | null | undefined): boolean {
  return canReadTyreSetsByVehicle(access)
}

/** Mirrors backend `vehicle.read` (`GET /vehicles/:id`) (AUT-2406). */
export function canReadVehicle(access: Access | null | undefined): boolean {
  return can(access, 'vehicle.read')
}

/** Mirrors backend `settings.catalog_provider.read` (AUT-2406). */
export function canReadCatalogProviderSettings(access: Access | null | undefined): boolean {
  return can(access, 'settings.catalog_provider.read')
}

/** Mirrors the backend `workshop.order.update` permission, which guards the reschedule notice decision (AUT-2078). */
export function canInformRescheduledCustomer(access: Access | null | undefined): boolean {
  return can(access, 'workshop.order.update')
}

/** Mirrors the backend `workshop.estimate.revise` permission, which guards discarding a draft (AUT-3893). */
export function canDiscardEstimate(access: Access | null | undefined): boolean {
  return can(access, 'workshop.estimate.revise')
}

/** Mirrors the backend `workshop.estimate.send` permission, which guards recording a follow-up (AUT-1929). */
export function canFollowUpEstimate(access: Access | null | undefined): boolean {
  return can(access, 'workshop.estimate.send')
}

export function canOpenWorkshopOrder(access: Access | null | undefined): boolean {
  return isSignedInMember(access)
}

/** Mechanics (TECH) stay on the mechanic shell; back-office roles can open invoices, vehicle stock, and inventory details (consistent with canOpenCustomer/Vehicle/WorkshopOrder). */
export function canOpenBackOfficeDetail(access: Access | null | undefined): boolean {
  return can(access, 'invoice.read')
}

/** Mirrors backend `invoice.draft.create`: reading invoices alone offers no "new invoice" entry (AUT-2380). */
export function canCreateInvoiceDraft(access: Access | null | undefined): boolean {
  return can(access, 'invoice.draft.create')
}

/** Mirrors backend `invoice.draft.edit`: without it the draft opens read-only (AUT-2380). */
export function canEditInvoiceDraft(access: Access | null | undefined): boolean {
  return can(access, 'invoice.draft.edit')
}

/** Mirrors backend `invoice.issue`: only issuers are offered "Rechnung ausstellen" (AUT-2380). */
export function canIssueInvoice(access: Access | null | undefined): boolean {
  return can(access, 'invoice.issue')
}

/** Vehicle stock reports: the report read permission of the catalogue. */
export function canViewVehicleStockReports(access: Access | null | undefined): boolean {
  return can(access, 'vehicle_stock.report.read')
}

/** Einstand and Rohertrag in the vehicle stock reports (AUT-3609): held by owner, admin and accounting by default. */
export function canViewVehicleStockMargin(access: Access | null | undefined): boolean {
  return can(access, 'vehicle_stock.report.margin')
}

/** Vehicle stock list, detail and their actions: `vehicle_stock.read` (the server still decides per request). */
export function canOpenVehicleStock(access: Access | null | undefined): boolean {
  return can(access, 'vehicle_stock.read')
}

export function canCreateVehiclePurchase(access: Access | null | undefined): boolean {
  return can(access, 'vehicle_purchase.create')
}

export function canCheckInWorkshopOrder(access: Access | null | undefined): boolean {
  return isSignedInMember(access)
}

export function canGenerateWorkshopJobCardPdf(access: Access | null | undefined): boolean {
  return isSignedInMember(access)
}

export function canAssignWorkshopOrderMechanic(access: Access | null | undefined): boolean {
  return isSignedInMember(access)
}

/**
 * Back-office task writes (add/delete, status, line items, from-catalog, pick-parts, checklist) are
 * restricted to OWNER/ADMIN/SALES plus DEMO, mirroring the backend `assertWorkshopTaskWriteRole`
 * (demo sessions write workshop tasks exactly like workshop orders). TECH keeps its
 * execution path on the mechanic routes.
 */
export function canManageWorkshopTasks(access: Access | null | undefined): boolean {
  return can(access, 'workshop.task.update')
}

/** Admin and workshop management correct clocked task time (AUT-3001); the server decides per request. */
export function canCorrectWorkshopLaborEntries(access: Access | null | undefined): boolean {
  return can(access, 'workshop.labor_entry.correct')
}

export function canPickWorkshopParts(access: Access | null | undefined): boolean {
  return can(access, 'workshop.parts.pick')
}

/** Mirrors the backend `parts.reservation.create` permission (the server still decides per request). */
export function canCreatePartsReservation(access: Access | null | undefined): boolean {
  return can(access, 'parts.reservation.create')
}

export function canRecordTyreMeasurement(access: Access | null | undefined): boolean {
  return can(access, 'tyre.measurement.create')
}

export function isWorkshopCheckInOpenStatus(status: string | null | undefined): boolean {
  return status === 'INTAKE' || status === 'IN_PROGRESS'
}

/** A planned appointment is accepted (SCHEDULED -> INTAKE) with "Fahrzeug annehmen" (AUT-2626). */
export function isWorkshopAcceptOpenStatus(status: string | null | undefined): boolean {
  return status === 'SCHEDULED'
}

/** Mirrors backend `workshop.order.create`: the acceptance posts the order with `scheduledOrderId`. */
export function canAcceptWorkshopOrder(access: Access | null | undefined): boolean {
  return can(access, 'workshop.order.create')
}

export function isWorkshopTechAssignableStatus(status: string | null | undefined): boolean {
  return status === 'SCHEDULED' || status === 'INTAKE' || status === 'IN_PROGRESS'
}

/** The server refuses every edit of an invoiced or cancelled order. */
export function isWorkshopOrderLockedStatus(status: string | null | undefined): boolean {
  return status === 'INVOICED' || status === 'CANCELLED'
}

/** Scheduled, in intake or in progress: the API books the tyre storage fee only on these (AUT-4183). */
export function isOpenWorkshopOrderStatus(status: string | null | undefined): boolean {
  return status === 'SCHEDULED' || status === 'INTAKE' || status === 'IN_PROGRESS'
}

/** A tyre set can be checked in on an open order of a customer; stock preparation has no customer's wheels. */
export function isTyreStorableOrder(order: { status?: string | null; purpose?: string | null }, hasCustomer: unknown): boolean {
  return Boolean(hasCustomer) && order.purpose !== 'STOCK_PREP' && isOpenWorkshopOrderStatus(order.status)
}

/** Holiday edit/delete mirror the PATCH/DELETE gate of the workshop holidays API. */
export function canManageWorkshopHolidays(access: Access | null | undefined): boolean {
  return can(access, 'workshop.settings.update')
}

/** Import history and job actions mirror the tenant-admin gate on GET /api/imports (OWNER/ADMIN only). */
export function canManageImportJobs(access: Access | null | undefined): boolean {
  return can(access, 'import.job.read')
}

/**
 * Credit-note read scope mirrors the backend BACK_OFFICE gate on `credit_note.read`
 * (OWNER/ADMIN/SALES/ACCOUNTING). Read roles may fetch an already-generated PDF over GET only;
 * generating one over POST needs `canManageCreditNotes` (OWNER/ADMIN/ACCOUNTING).
 */
export function canPrintCreditNote(access: Access | null | undefined): boolean {
  return can(access, 'credit_note.read')
}

/** Mirrors backend `views.shared.manage` permission (OWNER, ADMIN). */
export function canManageSharedSavedViews(access: Access | null | undefined): boolean {
  return can(access, 'views.shared.manage')
}

/** Same roles the party endpoints accept for writes. */
export function canManageVehicleParties(access: Access | null | undefined): boolean {
  return can(access, 'vehicle.party.manage')
}

/** Who may record the contact result of a recall or campaign (AUT-3676). */
export function canManageVehicleNotices(access: Access | null | undefined): boolean {
  return can(access, 'vehicle.notice.manage')
}

/** Who may enter a recall or campaign by hand. */
export function canCreateVehicleCampaign(access: Access | null | undefined): boolean {
  return can(access, 'vehicle.campaign.create')
}

/** Art. 15 and Art. 20 downloads: admins only, as the API enforces. */
export function canExportCustomerData(access: Access | null | undefined): boolean {
  return can(access, 'customer.gdpr_export')
}

export function canEraseCustomerData(access: Access | null | undefined): boolean {
  return can(access, 'customer.erase')
}

/** Who may read the consent ledger and the privacy declaration card. */
export function canReadCustomerConsent(access: Access | null | undefined): boolean {
  return can(access, 'customer.consent.read')
}

/** Same roles as the customer consent ledger. */
export function canManageCustomerConsent(access: Access | null | undefined): boolean {
  return can(access, 'customer.consent.record')
}

/** Lifting an Art. 21 objection is for owner and admin only. */
export function canLiftCustomerPrivacyObjection(access: Access | null | undefined): boolean {
  return can(access, 'customer.privacy_objection.lift')
}

/** Publishing the privacy declaration templates that hold the consent texts (AUT-2832). */
export function canManagePrivacyTemplates(access: Access | null | undefined): boolean {
  return can(access, 'settings.integrations.autosign.manage') && canManageCustomerConsent(access)
}

/** Without `employee.details.read` a colleague is only name, role and status (AUT-3057). */
export function canReadEmployeeDetails(access: Access | null | undefined): boolean {
  return can(access, 'employee.details.read')
}

/** Creating an employee follows `employee.create`, independent of leave management. */
export function canCreateEmployee(access: Access | null | undefined): boolean {
  return can(access, 'employee.create')
}

export function canUpdateEmployee(access: Access | null | undefined): boolean {
  return can(access, 'employee.update')
}

/** HR management actions (employees, leave approvals/adjustments) are restricted to OWNER/ADMIN. */
export function canManageHr(access: Access | null | undefined): boolean {
  return can(access, 'hr.leave.update')
}

/**
 * Team leave calendar and month navigation: readers who book their own leave (OWNER, ADMIN, SALES; not DEMO), and
 * readers without any own-leave right (the management template).
 */
export function canViewTeamLeave(access: Access | null | undefined): boolean {
  return can(access, 'hr.leave.read') && (can(access, 'hr.self.leave.create') || !can(access, 'hr.self.leave.read'))
}

/** The employee list endpoint (GET /employees) needs `employee.read`; other roles must not call it. */
export function canReadEmployees(access: Access | null | undefined): boolean {
  return can(access, 'employee.read')
}

/** Any signed-in member with an employee record and the own-leave rights can book leave. */
export function canBookLeave(access: Access | null | undefined): boolean {
  return isSignedInMember(access) && can(access, 'hr.self.leave.read')
}

/** Mechanics (TECH) stay on the mechanic shell; back-office roles manage purchase orders and vendors. */
export function canManagePurchaseOrders(access: Access | null | undefined): boolean {
  return isSignedInMember(access) && !isMechanicProfile(access)
}

/** Purchase order actions follow their own permission; reading alone offers no action button (AUT-1554). */
export function canCreatePurchaseOrder(access: Access | null | undefined): boolean {
  return can(access, 'purchase.order.create')
}

/** "Ware ohne Bestellung" orders and receives in one step, so it needs both permissions. */
export function canReceiveWithoutOrder(access: Access | null | undefined): boolean {
  return canCreatePurchaseOrder(access) && canReceivePurchaseOrder(access)
}

export function canReadPurchaseOrder(access: Access | null | undefined): boolean {
  return can(access, 'purchase.order.read')
}

export function canUpdatePurchaseOrder(access: Access | null | undefined): boolean {
  return can(access, 'purchase.order.update')
}

export function canDeletePurchaseOrder(access: Access | null | undefined): boolean {
  return can(access, 'purchase.order.delete')
}

export function canSendPurchaseOrder(access: Access | null | undefined): boolean {
  return can(access, 'purchase.order.send')
}

export function canReceivePurchaseOrder(access: Access | null | undefined): boolean {
  return can(access, 'purchase.order.receive')
}

/** "Create bill" on an order opens the bill form, which needs the bill permission (not the order one). */
export function canCreatePurchaseBill(access: Access | null | undefined): boolean {
  return can(access, 'purchase.invoice.create')
}

export function canCreateBillFromPurchaseOrder(access: Access | null | undefined): boolean {
  return can(access, 'purchase.invoice.create')
}

/** Mirrors backend `vendor.create` (AUT-1827): reading vendors alone offers no "new vendor" entry. */
export function canCreateVendor(access: Access | null | undefined): boolean {
  return can(access, 'vendor.create')
}

/** Mirrors backend `vendor.update`: inline edits, brands and price-list import on the vendor detail. */
export function canUpdateVendor(access: Access | null | undefined): boolean {
  return can(access, 'vendor.update')
}

/** Mirrors the backend of the supplier article writes (AUT-3712): purchasing, not accounting. */
export function canManageVendorArticles(access: Access): boolean {
  return can(access, 'purchase.order.update')
}

/** Mirrors backend `vendor.bank.manage`: IBAN and BIC of a vendor, masked without it (AUT-3702). */
export function canManageVendorBank(access: Parameters<typeof canUpdateVendor>[0]) {
  return can(access, 'vendor.bank.manage')
}

/** Mirrors backend `vendor.delete`. */
export function canDeleteVendor(access: Access | null | undefined): boolean {
  return can(access, 'vendor.delete')
}

/** The data import lives in the admin-only settings tab; offer its entry points only to members who can open it (AUT-1844). */
export function canOpenDataImport(access: Access | null | undefined): boolean {
  return can(access, 'member.update')
}

/** Tyre storage hotel write actions (edit, check-in, check-out, move, dispose, create). */
export function canWriteTyreSet(access: Access | null | undefined): boolean {
  return can(access, 'tyre.set.update')
}

/** Einlagern, Auslagern, Umlagern and Entsorgen of an existing set; TECH holds the first three (AUT-4182). */
export function canCheckInTyreSet(access: Access | null | undefined): boolean {
  return can(access, 'tyre.set.check_in')
}

export function canCheckOutTyreSet(access: Access | null | undefined): boolean {
  return can(access, 'tyre.set.check_out')
}

export function canMoveTyreSet(access: Access | null | undefined): boolean {
  return can(access, 'tyre.set.move')
}

export function canDisposeTyreSet(access: Access | null | undefined): boolean {
  return can(access, 'tyre.set.dispose')
}

/** Billing the storage fee: desk work, not part of the technician's Einlagern (AUT-4159, AUT-4182). */
export function canBillTyreStorageFee(access: Access | null | undefined): boolean {
  return can(access, 'tyre.set.update')
}

/** Creating and storing a tyre set (list button, vehicle and customer cards, Cmd+K). Not for TECH. */
export function canCreateTyreSet(access: Access | null | undefined): boolean {
  return can(access, 'tyre.set.create') && can(access, 'tyre.set.check_in')
}

/** Reading a customer's tyre sets (customer card); ACCOUNTING and TECH get 403 from the API. */
export function canReadTyreSetsByCustomer(access: Access | null | undefined): boolean {
  return can(access, 'tyre.set.read')
}

/** Sign and generate the Einlagerungsschein: desk work, not part of the technician's Einlagern (AUT-4182). */
export function canGenerateTyreReceipt(access: Access | null | undefined): boolean {
  return can(access, 'tyre.set.update')
}

/** Download and reprint of a generated Einlagerungsschein; TECH gets 403 (AUT-2493). */
export function canReadTyreReceipt(access: Access | null | undefined): boolean {
  return can(access, 'tyre.set.read')
}

/** Printing a tyre-set tag is available to any viewer with an active session role. */
export function canPrintTyreSetTag(access: Access | null | undefined): boolean {
  return isSignedInMember(access)
}

/** Scanning a tyre label needs the same sign-in as reading tyre sets; the API (resolve) enforces the rest. */
export function canScanTyreLabel(access: Access | null | undefined): boolean {
  return isSignedInMember(access)
}

/** Stock transfer creation is a back-office action (TECH stays in mechanic shell). */
export function canCreateStockTransfer(access: Access | null | undefined): boolean {
  return isSignedInMember(access) && !isMechanicProfile(access)
}

/** Approving or rejecting a stock transfer requires OWNER or ADMIN (plus source site membership). */
export function canApproveOrRejectStockTransferRole(access: Access | null | undefined): boolean {
  return can(access, 'stock.transfer.approve')
}

/** Tick and untick in "Reifen vorbereiten" reuse the backend permission `tyre.set.inspect`. */
export function canPrepareTyreSet(access: Access | null | undefined): boolean {
  return can(access, 'tyre.set.inspect')
}

/** The backend lets TECH (inspect, no tyre.set.read) read the prepare list, so either permission opens it. */
export function canOpenTyrePrepareList(access: Access | null | undefined): boolean {
  return canAny(access, ['tyre.set.read', 'tyre.set.inspect'])
}

/** Opens a record's change history in the audit log (backend: `audit.read`). */
export function canReadAuditHistory(access: Access | null | undefined): boolean {
  return can(access, 'audit.read')
}
