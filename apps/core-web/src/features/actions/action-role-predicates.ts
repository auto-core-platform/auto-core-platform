/**
 * Shared role and status gating predicates used by both registry action definitions
 * and page/row-behaviour components. Backend authorization remains authoritative.
 */

import type { SalesOrder } from '@/api/types'
import { canManageWorkshopEstimates } from '@/features/workshop/workshop-estimate-permissions'
import { canReadCreditNotes } from '@/lib/credit-note-quantity'

/** Work order and appointment creation (Cmd+K, phone Create button). Mechanics (TECH) stay in the mechanic shell. */
export function canCreateWorkshopEntry(role: string | null | undefined): boolean {
  return role !== 'TECH'
}

/**
 * Command mode in Cmd+K mirrors the roles the command API accepts for interpret
 * (OWNER/ADMIN/SALES). Techs and demo members keep the plain palette.
 */
export function canUseWorkshopCommand(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN' || role === 'SALES'
}

/**
 * Proposing and applying workshop command booking packages requires supervisor write access (OWNER/ADMIN),
 * matching the backend PROPOSE_ROLES in WorkshopCommandService.
 */
export function canApplyWorkshopCommand(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN'
}

/** Setting a bill-to customer or a workshop order bill-to: every desktop role except mechanics (TECH gets 403 from the API). */
export function canEditBillTo(role: string | null | undefined): boolean {
  return role !== undefined && role !== null && role !== '' && role !== 'TECH'
}

export function canOpenCustomer(role: string | null | undefined): boolean {
  return role !== ''
}

/** Mirrors backend `customer.note.read` / `customer.note.manage` (OWNER, ADMIN, SALES; excludes ACCOUNTING, TECH, DEMO). */
export function canReadCustomerNotes(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN' || role === 'SALES'
}

export function canManageCustomerNotes(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN' || role === 'SALES'
}

export function canLiftCustomerLegacyRestriction(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN' || role === 'SALES'
}

/** Mirrors list delete access: any signed-in role that can open the customer list. */
export function canDeleteCustomerFromList(role: string | null | undefined): boolean {
  return role !== ''
}

/** Mirrors backend `sales.order.create` (BACK_OFFICE: OWNER, ADMIN, SALES). */
export function canCreateSalesOrder(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN' || role === 'SALES'
}

/** Mirrors backend `sales.order.delete` (BACK_OFFICE: OWNER, ADMIN, SALES). */
export function canDeleteSalesOrder(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN' || role === 'SALES'
}

export function isSalesOrderDraftDeletable(
  order: Pick<SalesOrder, 'status' | 'invoice'>,
): boolean {
  return order.status === 'DRAFT' && !order.invoice
}

/** Mirrors the backend `assertCanMutateInventoryStock`: only OWNER/ADMIN edit catalog items (the server still decides per record). */
export function canEditInventoryItems(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN'
}

export function canOpenVehicle(role: string | null | undefined): boolean {
  return role !== ''
}

/** Same roles as the estimate card on the work order (canManageWorkshopEstimates). */
export function canOpenEstimate(role: string | null | undefined): boolean {
  return canManageWorkshopEstimates(role)
}

export function canOpenWorkshopOrder(role: string | null | undefined): boolean {
  return role !== ''
}

/** Mechanics (TECH) stay on the mechanic shell; back-office roles can open invoices, vehicle stock, and inventory details (consistent with canOpenCustomer/Vehicle/WorkshopOrder). */
export function canOpenBackOfficeDetail(role: string | null | undefined): boolean {
  return role !== '' && role !== 'TECH'
}

/** Vehicle stock reports are open to every signed-in role (nav item and route have no role guard). */
export function canViewVehicleStockReports(role: string | null | undefined): boolean {
  return role !== ''
}

export function canCheckInWorkshopOrder(role: string | null | undefined): boolean {
  return role !== ''
}

export function canGenerateWorkshopJobCardPdf(role: string | null | undefined): boolean {
  return role !== ''
}

export function canAssignWorkshopOrderMechanic(role: string | null | undefined): boolean {
  return role !== ''
}

/**
 * Back-office task writes (add/delete, status, line items, from-catalog, pick-parts, checklist) are
 * restricted to OWNER/ADMIN/SALES plus DEMO, mirroring the backend `assertWorkshopTaskWriteRole`
 * (demo sessions write workshop tasks exactly like workshop orders). TECH keeps its
 * execution path on the mechanic routes.
 */
export function canManageWorkshopTasks(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN' || role === 'SALES' || role === 'DEMO'
}

export function canRecordTyreMeasurement(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN' || role === 'SALES' || role === 'TECH'
}

export function isWorkshopCheckInOpenStatus(status: string | null | undefined): boolean {
  return status === 'INTAKE' || status === 'IN_PROGRESS'
}

export function isWorkshopTechAssignableStatus(status: string | null | undefined): boolean {
  return status === 'SCHEDULED' || status === 'INTAKE' || status === 'IN_PROGRESS'
}

export function isWorkshopOrderLockedStatus(status: string | null | undefined): boolean {
  return status === 'INVOICED'
}

/** Import history and job actions mirror the tenant-admin gate on GET /api/imports (OWNER/ADMIN only). */
export function canManageImportJobs(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN'
}

/**
 * Credit-note read scope mirrors the backend BACK_OFFICE gate on `credit_note.read`
 * (OWNER/ADMIN/SALES). Read roles may fetch an already-generated PDF over GET only;
 * generating one over POST stays OWNER/ADMIN (`canManageCreditNotes`).
 */
export function canPrintCreditNote(role: string | null | undefined): boolean {
  return canReadCreditNotes(role)
}

/** Mirrors backend `views.shared.manage` permission (OWNER, ADMIN). */
export function canManageSharedSavedViews(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN'
}

/** Same roles the party endpoints accept for writes. */
export function canManageVehicleParties(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN' || role === 'SALES'
}

/** Same roles as the customer consent ledger. */
export function canManageCustomerConsent(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN' || role === 'SALES'
}

/** HR management actions (employees, leave approvals/adjustments) are restricted to OWNER/ADMIN. */
export function canManageHr(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN'
}

/** Team leave calendar and month navigation are visible to OWNER, ADMIN, and SALES. */
export function canViewTeamLeave(role: string | null | undefined): boolean {
  return canManageHr(role) || role === 'SALES'
}

/** Any signed-in member with an employee record can book leave. */
export function canBookLeave(role: string | null | undefined): boolean {
  return typeof role === 'string' && role !== ''
}

/** Mechanics (TECH) stay on the mechanic shell; back-office roles manage purchase orders and vendors. */
export function canManagePurchaseOrders(role: string | null | undefined): boolean {
  return role !== '' && role !== 'TECH'
}

export function canManageVendors(role: string | null | undefined): boolean {
  return role !== '' && role !== 'TECH'
}

/** Tyre storage hotel write actions (edit, check-in, check-out, move, dispose, create). */
export function canWriteTyreSet(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN' || role === 'SALES'
}

/** Printing a tyre-set tag is available to any viewer with an active session role. */
export function canPrintTyreSetTag(role: string | null | undefined): boolean {
  return role !== ''
}

/** Stock transfer creation is a back-office action (TECH stays in mechanic shell). */
export function canCreateStockTransfer(role: string | null | undefined): boolean {
  return canOpenBackOfficeDetail(role)
}

/** Approving or rejecting a stock transfer requires OWNER or ADMIN (plus source site membership). */
export function canApproveOrRejectStockTransferRole(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN'
}
