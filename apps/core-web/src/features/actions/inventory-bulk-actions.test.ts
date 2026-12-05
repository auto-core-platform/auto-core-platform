import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { InventoryItem } from '@/api/types'
import { ENTITY_ACTION_IDS } from './entity-action'
import { createInventoryBulkActions } from './inventory-bulk-actions'

const t = ((key: string) => key) as unknown as TFunction<'inventory'>
const item = (id: string) => ({ id }) as InventoryItem
const move = createInventoryBulkActions(t).find((action) => action.id === ENTITY_ACTION_IDS.inventoryItemMove)!

describe('inventory move action', () => {
  it.each([
    ['OWNER', true],
    ['ADMIN', true],
    ['SALES', true],
    ['TECH', false],
    ['ACCOUNTING', false],
  ] as const)('is allowed for %s: %s', (role, allowed) => {
    expect(move.isAllowed(accessForRole(role))).toBe(allowed)
  })

  it('is enabled only for exactly one selected article', () => {
    expect(move.isEnabled([])).toBe(false)
    expect(move.isEnabled([item('a')])).toBe(true)
    expect(move.isEnabled([item('a'), item('b')])).toBe(false)
  })
})
