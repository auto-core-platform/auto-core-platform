import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { createAccountingExportReadinessEmptyActions } from '@/features/actions/accounting-export-readiness-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { i18n } from '@/lib/i18n'
import { mapRegistryActionsToPalette } from './global-search-context-actions'

const t = i18n.getFixedT('de', 'finance') as TFunction<'finance'>

describe('accounting export readiness Cmd+K actions (AUT-1306)', () => {
  it('WHEN the palette opens on the page THEN "Aktueller Monat" and "Filter zurücksetzen" open the page action links', () => {
    const actions = createAccountingExportReadinessEmptyActions(t)
    const open = vi.fn()
    const items = mapRegistryActionsToPalette(
      [actions.currentMonth, actions.resetFilters],
      accessForRole('ACCOUNTING'),
      {},
      { showCurrentMonth: () => open(actions.currentMonth.id), resetFilters: () => open(actions.resetFilters.id) },
      () => '',
    )

    expect(items.map((item) => item.id)).toEqual([
      ENTITY_ACTION_IDS.accountingExportReadinessCurrentMonth,
      ENTITY_ACTION_IDS.accountingExportReadinessResetFilters,
    ])
    expect(items.map((item) => item.label)).toEqual(['Aktueller Monat', 'Filter zurücksetzen'])
    for (const item of items) item.onSelect()
    expect(open.mock.calls.map(([id]) => id)).toEqual([
      'accountingExportReadiness.currentMonth',
      'accountingExportReadiness.resetFilters',
    ])
  })
})
