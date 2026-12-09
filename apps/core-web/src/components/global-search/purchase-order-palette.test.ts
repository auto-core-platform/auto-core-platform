import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { ENTITY_ACTION_IDS, executeEntityAction } from '@/features/actions/entity-action'
import { createPurchaseOrderListActions, PURCHASE_ORDER_OVERDUE_HREF } from '@/features/actions/purchasing-vendor-actions'
import { i18n } from '@/lib/i18n'
import { mapRegistryActionsToPalette } from './global-search-context-actions'

const t = i18n.getFixedT('de', 'finance') as TFunction<'finance'>

describe('purchase order list Cmd+K actions', () => {
  it('WHEN a back-office user opens the palette THEN "Überfällig" applies the overdue filter via the list URL', () => {
    const navigate = vi.fn()
    const actions = createPurchaseOrderListActions(t)
    const items = mapRegistryActionsToPalette([actions.filterOverdue], accessForRole('ADMIN'), {}, { onFilterOverdue: () => navigate(PURCHASE_ORDER_OVERDUE_HREF) }, () => '')
    expect(items.map((item) => item.id)).toEqual([ENTITY_ACTION_IDS.purchaseOrderFilterOverdue])
    expect(items[0].label).toBe('Überfällig')
    executeEntityAction(actions.filterOverdue, {}, { onFilterOverdue: () => navigate(PURCHASE_ORDER_OVERDUE_HREF) })
    expect(navigate).toHaveBeenCalledWith('/purchase-orders?filter_status=OVERDUE')
  })

  it('WHEN a mechanic opens the palette THEN the overdue filter is not offered', () => {
    const items = mapRegistryActionsToPalette([createPurchaseOrderListActions(t).filterOverdue], accessForRole('TECH'), {}, { onFilterOverdue: vi.fn() }, () => '')
    expect(items).toEqual([])
  })
})
