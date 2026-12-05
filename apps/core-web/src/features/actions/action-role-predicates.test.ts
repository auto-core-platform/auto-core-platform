import { describe, expect, it } from 'vitest'

import type { Access } from '@/access/access'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import {
  canApplyWorkshopCommand,
  canApproveOrRejectStockTransferRole,
  canAssignWorkshopOrderMechanic,
  canBookLeave,
  canCheckInWorkshopOrder,
  canCreateStockTransfer,
  canCreateWorkshopEntry,
  canDeleteCustomerFromList,
  canEditBillTo,
  canDeleteSalesOrder,
  canEditInventoryItems,
  canGenerateWorkshopJobCardPdf,
  canLiftCustomerLegacyRestriction,
  canManageCustomerConsent,
  canManageCustomerNotes,
  canManageHr,
  canManageImportJobs,
  canManagePurchaseOrders,
  canManageSharedSavedViews,
  canManageVehicleParties,
  canManageVendors,
  canManageWorkshopTasks,
  canOpenBackOfficeDetail,
  canViewVehicleStockReports,
  canOpenCustomer,
  canOpenEstimate,
  canOpenVehicle,
  canOpenWorkshopOrder,
  canPrintCreditNote,
  canPrintTyreSetTag,
  canReadCustomerNotes,
  canRecordTyreMeasurement,
  canUseWorkshopCommand,
  canViewTeamLeave,
  canWriteTyreSet,
  isSalesOrderDraftDeletable,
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
 * `[predicate, roles that may]`. Visible actions stay identical for OWNER/ADMIN/TECH/SALES/DEMO, except
 * where the old rule was any signed-in role while the backend never admitted the role: those
 * follow the backend operation now (`BACKEND_ONLY_DENIED`).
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
  ['canDeleteCustomerFromList', canDeleteCustomerFromList, EVERYONE],
  ['canDeleteSalesOrder', canDeleteSalesOrder, BACK_OFFICE],
  ['canEditInventoryItems', canEditInventoryItems, ADMINS],
  ['canOpenVehicle', canOpenVehicle, EVERYONE],
  ['canOpenEstimate', canOpenEstimate, BACK_OFFICE],
  ['canOpenWorkshopOrder', canOpenWorkshopOrder, EVERYONE],
  ['canOpenBackOfficeDetail', canOpenBackOfficeDetail, NOT_TECH],
  ['canViewVehicleStockReports', canViewVehicleStockReports, EVERYONE],
  ['canCheckInWorkshopOrder', canCheckInWorkshopOrder, EVERYONE],
  ['canGenerateWorkshopJobCardPdf', canGenerateWorkshopJobCardPdf, EVERYONE],
  ['canAssignWorkshopOrderMechanic', canAssignWorkshopOrderMechanic, EVERYONE],
  ['canManageWorkshopTasks', canManageWorkshopTasks, NOT_TECH],
  ['canRecordTyreMeasurement', canRecordTyreMeasurement, ['OWNER', 'ADMIN', 'SALES', 'TECH']],
  ['canManageImportJobs', canManageImportJobs, ADMINS],
  ['canPrintCreditNote', canPrintCreditNote, BACK_OFFICE],
  ['canManageSharedSavedViews', canManageSharedSavedViews, ADMINS],
  ['canManageVehicleParties', canManageVehicleParties, BACK_OFFICE],
  ['canManageCustomerConsent', canManageCustomerConsent, BACK_OFFICE],
  ['canManageHr', canManageHr, ADMINS],
  ['canViewTeamLeave', canViewTeamLeave, BACK_OFFICE],
  ['canBookLeave', canBookLeave, EVERYONE],
  ['canManagePurchaseOrders', canManagePurchaseOrders, NOT_TECH],
  ['canManageVendors', canManageVendors, NOT_TECH],
  ['canWriteTyreSet', canWriteTyreSet, BACK_OFFICE],
  ['canPrintTyreSetTag', canPrintTyreSetTag, EVERYONE],
  ['canCreateStockTransfer', canCreateStockTransfer, NOT_TECH],
  ['canApproveOrRejectStockTransferRole', canApproveOrRejectStockTransferRole, ADMINS],
]

/** Old any-role rules for actions the backend never granted: `[predicate, roles that lose the control]`. */
const BACKEND_ONLY_DENIED: Record<string, Roles> = {
  canOpenCustomer: ['TECH'],
  canDeleteCustomerFromList: ['TECH', 'DEMO'],
  canOpenVehicle: ['TECH'],
  canOpenWorkshopOrder: ['TECH'],
  canCheckInWorkshopOrder: ['TECH'],
  canGenerateWorkshopJobCardPdf: ['TECH'],
  canAssignWorkshopOrderMechanic: ['TECH', 'DEMO'],
  canBookLeave: ['DEMO'],
  canManagePurchaseOrders: ['DEMO'],
  canManageVendors: ['DEMO'],
  canPrintTyreSetTag: ['DEMO'],
  canViewVehicleStockReports: ['TECH'],
  canCreateStockTransfer: ['DEMO'],
}

describe('action-role-predicates', () => {
  it.each(BEFORE)('%s keeps the visible actions of every role', (name, predicate, before) => {
    for (const role of FIVE) {
      const denied = BACKEND_ONLY_DENIED[name]?.includes(role) ?? false
      expect(predicate(accessForRole(role)), `${name} for ${role}`).toBe(before.includes(role) && !denied)
    }
  })

  it.each(BEFORE)('%s allows nothing for a member without a role or a loaded answer', (_name, predicate) => {
    expect(predicate(accessForRole(null))).toBe(false)
    expect(predicate(undefined)).toBe(false)
  })

  it('limits sales order delete to back-office roles and draft orders without an invoice', () => {
        expect(isSalesOrderDraftDeletable({ status: 'DRAFT', invoice: null })).toBe(true)
    expect(isSalesOrderDraftDeletable({ status: 'CONFIRMED', invoice: null })).toBe(false)
    expect(isSalesOrderDraftDeletable({ status: 'DRAFT', invoice: { id: 'inv-1' } })).toBe(false)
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

    expect(isWorkshopOrderLockedStatus('INVOICED')).toBe(true)
    expect(isWorkshopOrderLockedStatus('IN_PROGRESS')).toBe(false)
  })
})
