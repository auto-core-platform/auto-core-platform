import { describe, expect, it } from 'vitest'
import { bayKeys } from '@/api/bays'
import { siteKeys } from '@/api/sites'
import { employeeKeys } from '@/api/employees'
import { inventoryCountKeys } from '@/api/inventory-counts'
import { loanerKeys } from '@/api/loaner-vehicles'
import { locationKeys } from '@/api/locations'
import { bankReconciliationKeys } from '@/api/useBankReconciliation'
import { receivablesKeys } from '@/api/receivables'
import { financeKeys } from '@/api/useFinance'
import {
  BANK_RECONCILIATION_ROOT,
  BAY_ROOT,
  SITE_ROOT,
  EMPLOYEE_ROOT,
  INVENTORY_COUNT_ROOT,
  LOANER_ROOT,
  LOCATION_ROOT,
  RECEIVABLES_ROOT,
  REVENUE_GROUPS_ROOT,
} from './realtime-query-roots'

describe('realtime query roots', () => {
  it('stay equal to the key factories of the api modules', () => {
    expect([
      EMPLOYEE_ROOT,
      LOANER_ROOT,
      BANK_RECONCILIATION_ROOT,
      RECEIVABLES_ROOT,
      REVENUE_GROUPS_ROOT,
      LOCATION_ROOT,
      INVENTORY_COUNT_ROOT,
      BAY_ROOT,
      SITE_ROOT,
    ]).toEqual([
      employeeKeys.all,
      loanerKeys.all,
      bankReconciliationKeys.all,
      receivablesKeys.all,
      financeKeys.revenueGroups(),
      locationKeys.all,
      inventoryCountKeys.all,
      bayKeys.all,
      siteKeys.all,
    ])
  })
})
