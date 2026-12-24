// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

import type { TFunction } from 'i18next'

import { accessForRole } from '@/access/test-access'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { isRegisteredEntityActionId } from './entity-action'
import { createHrMonthExportActions } from './hr-actions'

const t = ((key: string) => key) as TFunction<'hr'>

describe('month export actions (AUT-3015)', () => {
  const { days, totals } = createHrMonthExportActions(t)

  it('are registered and allowed for the month report readers only', () => {
    for (const action of [days, totals]) {
      expect(isRegisteredEntityActionId(action.id)).toBe(true)
      // ACCOUNTING reads the month report and its payroll CSVs (AUT-3018).
      expect((['OWNER', 'ADMIN', 'ACCOUNTING'] as const).map((role) => action.isAllowed(accessForRole(role)))).toEqual([true, true, true])
      expect((['SALES', 'TECH', null] as const).map((role) => action.isAllowed(accessForRole(role)))).toEqual([false, false, false])
    }
  })

  it('are disabled without records', () => {
    expect([days, totals].map((action) => action.isEnabled({ hasRecords: false }))).toEqual([false, false])
  })

  it('appear in Cmd+K and run their own file', () => {
    const context = { exportDays: vi.fn(), exportTotals: vi.fn() }
    const items = mapRegistryActionsToPalette([days, totals], accessForRole('ADMIN'), { hasRecords: true }, context, () => '')
    expect(items.map((item) => item.label)).toEqual(['clock.month.export', 'clock.month.exportTotals'])
    totals.run({ hasRecords: true }, context)
    expect(context.exportTotals).toHaveBeenCalledTimes(1)
    expect(context.exportDays).not.toHaveBeenCalled()
  })
})
