import { describe, expect, it } from 'vitest'
import type { InventoryCount, InventoryCountLine } from '@/api/inventory-counts'
import { ROLE_PERMISSIONS } from '@/access/role-permissions'
import { toAccess } from '@/access/access'
import {
  canEnterCounts,
  counterProgress,
  differingLineCount,
  lineDifference,
  lineDifferenceValue,
  parseBlockedLines,
  totalDifferenceValue,
} from './inventory-count-logic'

function line(overrides: Partial<InventoryCountLine> = {}): InventoryCountLine {
  return {
    id: 'l1',
    catalogItemId: 'c1',
    sku: 'SKU-1',
    itemName: 'Filter',
    locationId: 'b1',
    locationCode: 'BIN-1',
    expectedQtySnapshot: '10',
    unitCost: '2.50',
    addedOnScanner: false,
    countedQty: '8',
    entries: [],
    ...overrides,
  }
}

describe('inventory count line math', () => {
  it('computes counted minus expected and values it at the cost price', () => {
    expect(lineDifference(line())).toBe(-2)
    expect(lineDifferenceValue(line())).toBe(-5)
  })

  it('has no difference while uncounted or while the expected quantity is hidden (blind count)', () => {
    expect(lineDifference(line({ countedQty: null }))).toBeNull()
    expect(lineDifference(line({ expectedQtySnapshot: null }))).toBeNull()
  })

  it('has no value without a cost price', () => {
    expect(lineDifferenceValue(line({ unitCost: null }))).toBeNull()
  })

  it('sums values and counts only differing lines', () => {
    const lines = [line(), line({ id: 'l2', countedQty: '10' }), line({ id: 'l3', countedQty: '11' })]
    expect(totalDifferenceValue(lines)).toBe(-2.5)
    expect(differingLineCount(lines)).toBe(2)
  })
})

describe('counterProgress', () => {
  const entry = (id: string, userId: string | null, name: string | null, installationId: string | null = null) => ({
    id,
    quantity: '1',
    countedAt: '2026-12-05T08:00:00.000Z',
    countedByUserId: userId,
    countedByUserName: name,
    installationId,
    ledgerSeqAtCount: '1',
  })

  it('groups entries per counter and marks finished sessions', () => {
    const count: Pick<InventoryCount, 'lines' | 'finishedCounterIds'> = {
      finishedCounterIds: ['u1'],
      lines: [
        line({ id: 'a', entries: [entry('e1', 'u1', 'Ana'), entry('e2', 'u1', 'Ana')] }),
        line({ id: 'b', entries: [entry('e3', 'u1', 'Ana'), entry('e4', 'u2', 'Ben')] }),
      ],
    }
    expect(counterProgress(count)).toEqual([
      { key: 'u1', name: 'Ana', lineCount: 2, entryCount: 3, finished: true },
      { key: 'u2', name: 'Ben', lineCount: 1, entryCount: 1, finished: false },
    ])
  })

  it('is empty before the first entry', () => {
    expect(counterProgress({ finishedCounterIds: [], lines: [line()] })).toEqual([])
  })
})

describe('parseBlockedLines', () => {
  it('splits the server list and ignores anything that is not a string', () => {
    expect(parseBlockedLines('A-1 @ BIN-1; B-2 @ BIN-2')).toEqual(['A-1 @ BIN-1', 'B-2 @ BIN-2'])
    expect(parseBlockedLines(undefined)).toEqual([])
  })
})

describe('canEnterCounts', () => {
  const accessOf = (role: keyof typeof ROLE_PERMISSIONS) =>
    toAccess({ permissions: [...ROLE_PERMISSIONS[role]], uiProfile: 'STANDARD', permissionsVersion: 'test' })

  it('lets stock.count holders enter while the count is open or counting only', () => {
    expect(canEnterCounts('OPEN', accessOf('SALES'))).toBe(true)
    expect(canEnterCounts('COUNTING', accessOf('SALES'))).toBe(true)
    expect(canEnterCounts('COMPLETED', accessOf('SALES'))).toBe(false)
    expect(canEnterCounts('COUNTING', accessOf('TECH'))).toBe(false)
  })
})
