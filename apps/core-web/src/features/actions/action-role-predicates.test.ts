import { describe, expect, it } from 'vitest'

import type { Access } from '@/access/access'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import {
  canImportWorkshopMeasurement,
  canInvoiceWorkshopOrder,
  canReadCatalogProviderSettings,
  canReadTyreSetsByVehicle,
  canReadVehicle,
  canReadWorkshopMeasurements,
  canUpdateWorkshopOrder,
  canApplyWorkshopCommand,
  canApproveOrRejectStockTransferRole,
  canAssignWorkshopOrderMechanic,
  canBookLeave,
  canCheckInWorkshopOrder,
  canCreateBillFromPurchaseOrder,
  canCreatePurchaseOrder,
  canCreateStockTransfer,
  canDeletePurchaseOrder,
  canReceivePurchaseOrder,
  canSendPurchaseOrder,
  canUpdatePurchaseOrder,
  canCreateWorkshopEntry,
  canDeleteCustomerFromList,
  canCreateCustomer,
  canUpdateCustomer,
  canEditBillTo,
  canDeleteSalesOrder,
  canEditInventoryItems,
  canReceiveInventoryStock,
  canGenerateWorkshopJobCardPdf,
  canLiftCustomerLegacyRestriction,
  canManageCustomerConsent,
  canManageCustomerNotes,
  canCreateEmployee,
  canManageHr,
  canManageImportJobs,
  canManagePurchaseOrders,
  canManageSharedSavedViews,
  canManageVehicleParties,
  canCreateVendor,
  canDeleteVendor,
  canUpdateVendor,
  canManageWorkshopTasks,
  canOpenBackOfficeDetail,
  canOpenVehicleStock,
  canViewVehicleStockReports,
  canOpenCustomer,
  canOpenEstimate,
  canEditVehicle,
  canOpenVehicle,
  canOpenWorkshopOrder,
  canPrintCreditNote,
  canPrintTyreSetTag,
  canReadCustomerNotes,
  canRecordTyreMeasurement,
  canUseWorkshopCommand,
  canViewTeamLeave,
  canWriteTyreSet,
  hasSalesOrderPicks,
  isSalesOrderCancellable,
  isSalesOrderDraftDeletable,
  isSalesOrderIssued,
  isWorkshopCheckInOpenStatus,
  isWorkshopOrderLockedStatus,
  isWorkshopTechAssignableStatus,
} from './action-role-predicates'

type Roles = readonly FixtureRole[]
const ADMINS: Roles = ['OWNER', 'ADMIN']
const BACK_OFFICE: Roles = ['OWNER', 'ADMIN', 'SALES']
const NOT_TECH: Roles = ['OWNER', 'ADMIN', 'SALES', 'DEMO']
const EVERYONE: Roles = ['OWNER', 'ADMIN', 'SALES', 'DEMO', 'TECH']
const FIVE: Roles = ['OWNER', 'ADMIN', 'TECH', 'SALES', 'DEMO']

/**
 * The roles that held each action before the predicates moved to permission identifiers (AUT-866), as
 * `[predicate, roles that may]`. Visible actions stay identical for OWNER/ADMIN/TECH/SALES/DEMO; the
 * server still answers per request.
 */
const BEFORE: readonly [string, (access: Access | null | undefined) => boolean, Roles][] = [
  ['canCreateWorkshopEntry', canCreateWorkshopEntry, NOT_TECH],
  ['canUseWorkshopCommand', canUseWorkshopCommand, BACK_OFFICE],
  ['canApplyWorkshopCommand', canApplyWorkshopCommand, ADMINS],
  ['canEditBillTo', canEditBillTo, NOT_TECH],
  ['canOpenCustomer', canOpenCustomer, EVERYONE],
  ['canReadCustomerNotes', canReadCustomerNotes, BACK_OFFICE],
  ['canManageCustomerNotes', canManageCustomerNotes, BACK_OFFICE],
  ['canLiftCustomerLegacyRestriction', canLiftCustomerLegacyRestriction, BACK_OFFICE],
  // AUT-2826: the customer writes follow customer.create/update/delete; TECH and ACCOUNTING only read, DEMO cannot delete.
  ['canDeleteCustomerFromList', canDeleteCustomerFromList, BACK_OFFICE],
  ['canCreateCustomer', canCreateCustomer, NOT_TECH],
  ['canUpdateCustomer', canUpdateCustomer, NOT_TECH],
  ['canDeleteSalesOrder', canDeleteSalesOrder, BACK_OFFICE],
  ['canEditInventoryItems', canEditInventoryItems, ADMINS],
  ['canReceiveInventoryStock', canReceiveInventoryStock, ADMINS],
  ['canOpenVehicle', canOpenVehicle, NOT_TECH],
  ['canEditVehicle', canEditVehicle, NOT_TECH],
  ['canOpenEstimate', canOpenEstimate, BACK_OFFICE],
  ['canOpenWorkshopOrder', canOpenWorkshopOrder, EVERYONE],
  ['canOpenBackOfficeDetail', canOpenBackOfficeDetail, NOT_TECH],
  ['canViewVehicleStockReports', canViewVehicleStockReports, NOT_TECH],
  ['canOpenVehicleStock', canOpenVehicleStock, NOT_TECH],
  ['canCheckInWorkshopOrder', canCheckInWorkshopOrder, EVERYONE],
  ['canGenerateWorkshopJobCardPdf', canGenerateWorkshopJobCardPdf, EVERYONE],
  ['canAssignWorkshopOrderMechanic', canAssignWorkshopOrderMechanic, EVERYONE],
  ['canManageWorkshopTasks', canManageWorkshopTasks, NOT_TECH],
  ['canUpdateWorkshopOrder', canUpdateWorkshopOrder, NOT_TECH],
  ['canInvoiceWorkshopOrder', canInvoiceWorkshopOrder, BACK_OFFICE],
  ['canImportWorkshopMeasurement', canImportWorkshopMeasurement, BACK_OFFICE],
  ['canReadWorkshopMeasurements', canReadWorkshopMeasurements, EVERYONE],
  ['canReadTyreSetsByVehicle', canReadTyreSetsByVehicle, ['OWNER', 'ADMIN', 'SALES', 'TECH']],
  ['canReadVehicle', canReadVehicle, NOT_TECH],
  ['canReadCatalogProviderSettings', canReadCatalogProviderSettings, ADMINS],
  ['canRecordTyreMeasurement', canRecordTyreMeasurement, ['OWNER', 'ADMIN', 'SALES', 'TECH']],
  ['canManageImportJobs', canManageImportJobs, ADMINS],
  ['canPrintCreditNote', canPrintCreditNote, BACK_OFFICE],
  ['canManageSharedSavedViews', canManageSharedSavedViews, ADMINS],
  ['canManageVehicleParties', canManageVehicleParties, BACK_OFFICE],
  ['canManageCustomerConsent', canManageCustomerConsent, BACK_OFFICE],
  ['canManageHr', canManageHr, ADMINS],
  ['canCreateEmployee', canCreateEmployee, ADMINS],
  ['canViewTeamLeave', canViewTeamLeave, BACK_OFFICE],
  ['canBookLeave', canBookLeave, EVERYONE],
  ['canManagePurchaseOrders', canManagePurchaseOrders, NOT_TECH],
  // AUT-1827: vendor actions follow vendor.create/update/delete; DEMO only reads, ACCOUNTING and TECH hold none.
  ['canCreateVendor', canCreateVendor, BACK_OFFICE],
  ['canUpdateVendor', canUpdateVendor, BACK_OFFICE],
  ['canDeleteVendor', canDeleteVendor, BACK_OFFICE],
  // AUT-1554: each order action follows its own permission; DEMO only reads and ACCOUNTING holds none.
  ['canCreatePurchaseOrder', canCreatePurchaseOrder, BACK_OFFICE],
  ['canUpdatePurchaseOrder', canUpdatePurchaseOrder, BACK_OFFICE],
  ['canDeletePurchaseOrder', canDeletePurchaseOrder, BACK_OFFICE],
  ['canSendPurchaseOrder', canSendPurchaseOrder, BACK_OFFICE],
  ['canReceivePurchaseOrder', canReceivePurchaseOrder, BACK_OFFICE],
  ['canCreateBillFromPurchaseOrder', canCreateBillFromPurchaseOrder, BACK_OFFICE],
  ['canWriteTyreSet', canWriteTyreSet, BACK_OFFICE],
  ['canPrintTyreSetTag', canPrintTyreSetTag, EVERYONE],
  ['canCreateStockTransfer', canCreateStockTransfer, NOT_TECH],
  ['canApproveOrRejectStockTransferRole', canApproveOrRejectStockTransferRole, ADMINS],
]

describe('action-role-predicates', () => {
  it.each(BEFORE)('%s keeps the visible actions of every role', (name, predicate, before) => {
    for (const role of FIVE) {
      expect(predicate(accessForRole(role)), `${name} for ${role}`).toBe(before.includes(role))
    }
  })

  it.each(BEFORE)('%s allows nothing for a member without a role or a loaded answer', (_name, predicate) => {
    expect(predicate(accessForRole(null))).toBe(false)
    expect(predicate(undefined)).toBe(false)
  })

  it('limits sales order delete to back-office roles and draft orders without an invoice', () => {
        expect(isSalesOrderDraftDeletable({ status: 'DRAFT', invoice: null })).toBe(true)
    expect(isSalesOrderDraftDeletable({ status: 'CONFIRMED', invoice: null })).toBe(false)
    expect(isSalesOrderDraftDeletable({ status: 'DRAFT', invoice: { id: 'inv-1', status: 'DRAFT' } })).toBe(false)
  })

  it('WHEN a sales order is delivered THEN it is neither cancelled nor picked any more (AUT-4530)', () => {
    const items = [{ id: 'l1', picked_quantity: '2' }] as never
    expect(isSalesOrderCancellable({ status: 'DELIVERED', invoice: null })).toBe(false)
    expect(hasSalesOrderPicks({ status: 'DELIVERED', items })).toBe(false)
    expect(hasSalesOrderPicks({ status: 'COMPLETED', items })).toBe(true)
    expect(isSalesOrderIssued({ status: 'DELIVERED', invoice: null })).toBe(true)
  })

  it('evaluates workshop order status predicates consistently', () => {
    expect(isWorkshopCheckInOpenStatus('INTAKE')).toBe(true)
    expect(isWorkshopCheckInOpenStatus('IN_PROGRESS')).toBe(true)
    expect(isWorkshopCheckInOpenStatus('SCHEDULED')).toBe(false)
    expect(isWorkshopCheckInOpenStatus('COMPLETED')).toBe(false)
    expect(isWorkshopCheckInOpenStatus('INVOICED')).toBe(false)

    expect(isWorkshopTechAssignableStatus('SCHEDULED')).toBe(true)
    expect(isWorkshopTechAssignableStatus('INTAKE')).toBe(true)
    expect(isWorkshopTechAssignableStatus('IN_PROGRESS')).toBe(true)
    expect(isWorkshopTechAssignableStatus('COMPLETED')).toBe(false)
    expect(isWorkshopTechAssignableStatus('INVOICED')).toBe(false)
  })

  it.each([
    ['INVOICED', true],
    ['CANCELLED', true],
    ['IN_PROGRESS', false],
    ['COMPLETED', false],
  ])('locks a work order with status %s: %s', (status, locked) => {
    expect(isWorkshopOrderLockedStatus(status)).toBe(locked)
  })
})
