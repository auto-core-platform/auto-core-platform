import { describe, expect, it } from 'vitest'
import { bayKeys } from '@/api/bays'
import { siteKeys } from '@/api/sites'
import { invoiceKeys } from '@/api/sales'
import { salesOrderKeys } from '@/api/sales-orders'
import { creditNoteKeys } from '@/api/useCreditNotes'
import { employeeKeys } from '@/api/employees'
import { inventoryCountKeys } from '@/api/inventory-counts'
import { loanerKeys } from '@/api/loaner-vehicles'
import { locationKeys } from '@/api/locations'
import { bankReconciliationKeys } from '@/api/useBankReconciliation'
import { receivablesKeys } from '@/api/receivables'
import { dunningKeys } from '@/api/dunning'
import { financeKeys } from '@/api/useFinance'
import { legacyOpenItemKeys } from '@/api/useLegacyOpenItems'
import {
  BANK_RECONCILIATION_ROOT,
  BAY_ROOT,
  CREDIT_NOTES_ROOT,
  DUNNING_ROOT,
  INVOICES_ROOT,
  SITE_ROOT,
  EMPLOYEE_ROOT,
  INVENTORY_COUNT_ROOT,
  LEGACY_OPEN_ITEMS_ROOT,
  LOANER_ROOT,
  LOCATION_ROOT,
  RECEIVABLES_ROOT,
  REVENUE_GROUPS_ROOT,
  SALES_ORDERS_ROOT,
} from './realtime-query-roots'

describe('realtime query roots', () => {
  it('stay equal to the key factories of the api modules', () => {
    expect([
      EMPLOYEE_ROOT,
      LOANER_ROOT,
      BANK_RECONCILIATION_ROOT,
      RECEIVABLES_ROOT,
      REVENUE_GROUPS_ROOT,
      LEGACY_OPEN_ITEMS_ROOT,
      LOCATION_ROOT,
      INVENTORY_COUNT_ROOT,
      BAY_ROOT,
      SITE_ROOT,
      CREDIT_NOTES_ROOT,
      INVOICES_ROOT,
      SALES_ORDERS_ROOT,
      DUNNING_ROOT,
    ]).toEqual([
      employeeKeys.all,
      loanerKeys.all,
      bankReconciliationKeys.all,
      receivablesKeys.all,
      financeKeys.revenueGroups(),
      legacyOpenItemKeys.all,
      locationKeys.all,
      inventoryCountKeys.all,
      bayKeys.all,
      siteKeys.all,
      creditNoteKeys.all,
      invoiceKeys.all,
      salesOrderKeys.all,
      dunningKeys.all,
    ])
  })
})
