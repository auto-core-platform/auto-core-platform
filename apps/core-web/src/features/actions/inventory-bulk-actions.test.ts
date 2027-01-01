import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { InventoryItem } from '@/api/types'
import { ENTITY_ACTION_IDS } from './entity-action'
import { MAX_BULK_STOCK_LEVEL_ITEMS, createInventoryBulkActions } from './inventory-bulk-actions'

const t = ((key: string) => key) as unknown as TFunction<'inventory'>
const item = (id: string) => ({ id }) as InventoryItem
const actionOf = (id: string) => createInventoryBulkActions(t).find((action) => action.id === id)!
const move = actionOf(ENTITY_ACTION_IDS.inventoryItemMove)
const stockLevel = actionOf(ENTITY_ACTION_IDS.inventoryItemBulkStockLevel)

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

describe('inventory stock limit action (AUT-4903)', () => {
  it.each([
    ['OWNER', true],
    ['ADMIN', true],
    ['SALES', false],
    ['TECH', false],
    ['ACCOUNTING', false],
  ] as const)('is allowed for %s: %s', (role, allowed) => {
    expect(stockLevel.isAllowed(accessForRole(role))).toBe(allowed)
  })

  it.each([
    [0, false],
    [1, true],
    [MAX_BULK_STOCK_LEVEL_ITEMS, true],
    [MAX_BULK_STOCK_LEVEL_ITEMS + 1, false],
  ])('with %i selected parts is enabled: %s', (count, enabled) => {
    expect(stockLevel.isEnabled(Array.from({ length: count }, (_, index) => item(String(index))))).toBe(enabled)
  })
})
