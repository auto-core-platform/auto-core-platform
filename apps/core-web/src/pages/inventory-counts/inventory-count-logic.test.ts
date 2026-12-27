import { describe, expect, it } from 'vitest'
import type { InventoryCount, InventoryCountLine } from '@/api/inventory-counts'
import { ROLE_PERMISSIONS } from '@/access/role-permissions'
import { toAccess } from '@/access/access'
import {
  overdueDays,
  differenceTotals,
  sortLines,
  canEnterCounts,
  counterProgress,
  unfinishedCounters,
  uncountedInView,
  defaultLineFilter,
  filterLines,
  LINES_PAGE_SIZE,
  pageOfLines,
  unvaluedDifferingLines,
  valuationApplies,
  lineDifference,
  lineDifferenceValue,
  parseBlockedLines,
  movedSinceOpen,
  uncountedLineCount,
  uncountedStagedLines,
  itemListItemsWithoutLines,
  capListedItems,
  groupLinesByLocation,
  isAssumedZero,
} from './inventory-count-logic'

function line(overrides: Partial<InventoryCountLine> = {}): InventoryCountLine {
  return {
    id: 'l1',
    catalogItemId: 'c1',
    sku: 'SKU-1',
    itemName: 'Filter',
    unit: 'pcs',
    ean: null,
    oemNormalized: [],
    locationId: 'b1',
    locationCode: 'BIN-1',
    expectedQtySnapshot: '10',
    onHandAtCount: null,
    bookingDifference: null,
    unitCost: '2.50',
    addedOnScanner: false,
    addedOnWeb: false,
    recountRequested: false,
    implausible: false,
    stagingOrderId: null,
    stagingOrderNumber: null,
    hasStagedParts: false,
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

  it('flags differing lines without a valuation basis', () => {
    const lines = [line(), line({ id: 'l2', unitCost: null }), line({ id: 'l3', unitCost: null, countedQty: '10' })]
    expect(unvaluedDifferingLines(lines).map((entry) => entry.id)).toEqual(['l2'])
  })

  it('only expects a value once the count is completed or posted', () => {
    expect(['OPEN', 'COUNTING', 'DRAFT'].some((status) => valuationApplies(status as InventoryCount['status']))).toBe(false)
    expect(valuationApplies('COMPLETED')).toBe(true)
    expect(valuationApplies('POSTED')).toBe(true)
  })

  it('uses the difference the server books, not the quantity at opening', () => {
    const moved = line({ countedQty: '12', onHandAtCount: '12', bookingDifference: '0' })
    expect(lineDifference(moved)).toBe(0)
    expect(lineDifferenceValue(moved)).toBe(0)
    expect(lineDifference(line({ countedQty: '8', onHandAtCount: '12', bookingDifference: '-4' }))).toBe(-4)
  })

  it('reports stock moved since opening only when it differs', () => {
    expect(movedSinceOpen(line({ onHandAtCount: '12' }))).toBe(2)
    expect(movedSinceOpen(line({ onHandAtCount: '7' }))).toBe(-3)
    expect(movedSinceOpen(line({ onHandAtCount: '10' }))).toBeNull()
    expect(movedSinceOpen(line())).toBeNull()
    expect(movedSinceOpen(line({ onHandAtCount: '12', expectedQtySnapshot: null }))).toBeNull()
  })
})

describe('counterProgress', () => {
  const entry = (id: string, userId: string | null, name: string | null, installationId: string | null = null) => ({
    id,
    quantity: '1',
    countedAt: '2026-12-05T08:00:00.000Z',
    createdAt: '2026-12-05T08:00:00.000Z',
    countedByUserId: userId,
    countedByUserName: name,
    installationId,
    assumedZero: false,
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
      { key: 'u1', name: 'Ana', lineCount: 2, entryCount: 3, finished: true, userId: 'u1' },
      { key: 'u2', name: 'Ben', lineCount: 1, entryCount: 1, finished: false, userId: 'u2' },
    ])
  })

  it('is empty before the first entry', () => {
    expect(counterProgress({ finishedCounterIds: [], lines: [line()] })).toEqual([])
  })

  it('AUT-2120: unfinishedCounters names counters with a user who have not reported finished, not scanner installations', () => {
    const count = {
      finishedCounterIds: ['u1'],
      lines: [line({ id: 'a', entries: [entry('e1', 'u1', 'Ana'), entry('e2', 'u2', 'Ben'), entry('e3', null, null, 'scanner-1')] })],
    }
    expect(unfinishedCounters(count).map((counter) => counter.name)).toEqual(['Ben'])
  })

  it('AUT-2120: unfinishedCounters is empty when everybody reported finished or nobody counted', () => {
    expect(unfinishedCounters({ finishedCounterIds: ['u1'], lines: [line({ entries: [entry('e1', 'u1', 'Ana')] })] })).toEqual([])
    expect(unfinishedCounters({ finishedCounterIds: [], lines: [line()] })).toEqual([])
  })
})

describe('uncountedInView (AUT-2120)', () => {
  const lines = [line({ id: 'a', countedQty: '3' }), line({ id: 'b', countedQty: null }), line({ id: 'c', countedQty: null, recountRequested: true })]
  it('counts uncounted lines of the chosen filter only', () => {
    expect(uncountedInView(lines, 'all')).toBe(2)
    expect(uncountedInView(lines, 'uncounted')).toBe(2)
    expect(uncountedInView(lines, 'recount')).toBe(1)
    expect(uncountedInView(lines.slice(0, 1), 'all')).toBe(0)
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

describe('uncountedLineCount', () => {
  it('counts lines without a counted quantity; a counted 0 is counted', () => {
    expect(uncountedLineCount([])).toBe(0)
    expect(uncountedLineCount([line({ countedQty: '0' }), line({ countedQty: '4' })])).toBe(0)
    expect(uncountedLineCount([line({ countedQty: null }), line({ countedQty: '0' }), line({ countedQty: null })])).toBe(2)
  })
})

describe('filterLines and pageOfLines', () => {
  const lines = [
    line({ id: 'a', sku: 'OIL-1', countedQty: '10' }),
    line({ id: 'b', sku: 'BRAKE-2', locationCode: 'BIN-B', countedQty: '7' }),
    line({ id: 'c', sku: 'FILTER-3', countedQty: null }),
  ]

  it('searches SKU, name and bin and filters differences and uncounted lines', () => {
    expect(filterLines(lines, 'brake', 'all').map((l) => l.id)).toEqual(['b'])
    expect(filterLines(lines, 'bin-b', 'all').map((l) => l.id)).toEqual(['b'])
    expect(filterLines(lines, '', 'differences').map((l) => l.id)).toEqual(['b'])
    expect(filterLines(lines, '', 'uncounted').map((l) => l.id)).toEqual(['c'])
  })

  it('AUT-2116: the conspicuous filter keeps only lines the server flagged', () => {
    const flagged = [line({ id: 'a' }), line({ id: 'b', implausible: true })]
    expect(filterLines(flagged, '', 'implausible').map((l) => l.id)).toEqual(['b'])
  })

  it('AUT-1447: SKU search ignores separators and case', () => {
    const dashed = [line({ id: 'x', sku: 'AF-1006' }), line({ id: 'y', sku: 'OIL-1' })]
    for (const term of ['af1006', 'AF 1006', 'af-1006', 'Af/1006']) {
      expect(filterLines(dashed, term, 'all').map((l) => l.id)).toEqual(['x'])
    }
    expect(filterLines(dashed, '--', 'all')).toEqual([])
  })

  it('AUT-3157: matches EAN only exactly and OEM numbers with or without separators', () => {
    const coded = [
      line({ id: 'x', sku: 'OF-1007-MAH', ean: '4009026100071', oemNormalized: ['04E115561T', 'HU7008Z'] }),
      line({ id: 'y', sku: 'OIL-1', ean: '4009026999999', oemNormalized: ['1K0698451'] }),
    ]
    expect(filterLines(coded, '4009026100071', 'all').map((l) => l.id)).toEqual(['x'])
    expect(filterLines(coded, ' 4009026100071 ', 'all').map((l) => l.id)).toEqual(['x'])
    expect(filterLines(coded, '4009026', 'all')).toEqual([])
    for (const oem of ['04E-115-561-T', '04e 115 561 t', '04E115561T', 'hu-7008.z']) {
      expect(filterLines(coded, oem, 'all').map((l) => l.id)).toEqual(['x'])
    }
    expect(filterLines(coded, '04E', 'all')).toEqual([])
  })

  it('AUT-2115: the recount filter shows only requested lines and counters default to it while counting', () => {
    const flagged = [...lines, line({ id: 'd', recountRequested: true })]
    expect(filterLines(flagged, '', 'recount').map((l) => l.id)).toEqual(['d'])
    expect(defaultLineFilter({ status: 'COUNTING', lines: flagged })).toBe('recount')
    expect(defaultLineFilter({ status: 'COUNTING', lines })).toBe('all')
    expect(defaultLineFilter({ status: 'COMPLETED', lines: flagged })).toBe('all')
  })

  it('cuts 120 lines into pages of 50 and clamps the page', () => {
    const many = Array.from({ length: 120 }, (_, index) => index)
    expect(pageOfLines(many, 0).rows).toHaveLength(LINES_PAGE_SIZE)
    expect(pageOfLines(many, 2)).toMatchObject({ pageCount: 3, page: 2 })
    expect(pageOfLines(many, 2).rows).toHaveLength(20)
    expect(pageOfLines(many, 9).page).toBe(2)
    expect(pageOfLines([], 0)).toEqual({ rows: [], pageCount: 1, page: 0 })
  })
})

describe('AUT-2119: lines added by hand', () => {
  const base = { status: 'OPEN' as const, scope: 'ITEM_LIST' as const }

  it('counts item-list items that have no line yet', () => {
    const covered = line({ id: 'l1', catalogItemId: 'item-1' })
    expect(itemListItemsWithoutLines({ ...base, itemIds: ['item-1', 'item-2', 'item-3'], lines: [covered] })).toEqual(['item-2', 'item-3'])
    expect(itemListItemsWithoutLines({ ...base, itemIds: ['item-1'], lines: [covered] })).toEqual([])
  })

  it('stays silent for other scopes and for counts nobody can add to', () => {
    expect(itemListItemsWithoutLines({ ...base, scope: 'SITE', itemIds: ['item-9'], lines: [] })).toEqual([])
    expect(itemListItemsWithoutLines({ ...base, status: 'COMPLETED', itemIds: ['item-9'], lines: [] })).toEqual([])
    expect(itemListItemsWithoutLines({ ...base, status: 'COUNTING', itemIds: ['item-9'], lines: [] })).toEqual(['item-9'])
  })
})

describe('groupLinesByLocation', () => {
  it('groups consecutive lines of one bin', () => {
    const groups = groupLinesByLocation([
      line({ id: 'a', locationCode: 'A01' }),
      line({ id: 'b', locationCode: 'A01' }),
      line({ id: 'c', locationCode: 'GEN' }),
    ])
    expect(groups.map((g) => [g.locationCode, g.lines.map((l) => l.id)])).toEqual([
      ['A01', ['a', 'b']],
      ['GEN', ['c']],
    ])
  })

  it('returns no group for no lines', () => {
    expect(groupLinesByLocation([])).toEqual([])
  })
})

describe('overdueDays (AUT-2126)', () => {
  it('counts the days an unposted count is past its Stichtag', () => {
    expect(overdueDays({ status: 'COMPLETED', effectiveDate: '2026-12-31' }, '2027-01-08')).toBe(8)
  })

  it('is null on the Stichtag, before it, and for posted or cancelled counts', () => {
    expect(overdueDays({ status: 'OPEN', effectiveDate: '2026-12-31' }, '2026-12-31')).toBeNull()
    expect(overdueDays({ status: 'OPEN', effectiveDate: '2026-12-31' }, '2026-12-01')).toBeNull()
    expect(overdueDays({ status: 'POSTED', effectiveDate: '2026-12-01' }, '2027-01-08')).toBeNull()
    expect(overdueDays({ status: 'CANCELLED', effectiveDate: '2026-12-01' }, '2027-01-08')).toBeNull()
  })
})

describe('AUT-2119: capped item list note', () => {
  it('names at most ten items and counts the rest', () => {
    const ids = Array.from({ length: 500 }, (_, index) => `item-${index}`)
    const { shown, more } = capListedItems(ids)
    expect(shown).toHaveLength(10)
    expect(shown[0]).toBe('item-0')
    expect(more).toBe(490)
  })

  it('shows everything when there are few items', () => {
    expect(capListedItems(['a', 'b'])).toEqual({ shown: ['a', 'b'], more: 0 })
  })
})

describe('difference totals and value sort (AUT-2125)', () => {
  const over = line({ id: 'over', countedQty: '90', expectedQtySnapshot: '10', unitCost: '10' })
  const short = line({ id: 'short', countedQty: '0', expectedQtySnapshot: '80', unitCost: '10' })
  const small = line({ id: 'small', countedQty: '11', expectedQtySnapshot: '10', unitCost: '1' })

  it('keeps surplus and shortage apart so equal amounts do not net to an invisible zero', () => {
    const totals = differenceTotals([over, short, small, line({ id: 'same', countedQty: '10' }), line({ id: 'open', countedQty: null })])
    expect(totals).toEqual({ surplusValue: 801, shortageValue: -800, balance: 1, differenceCount: 3, uncounted: 1 })
  })

  it('is all zero for no lines', () => {
    expect(differenceTotals([])).toEqual({ surplusValue: 0, shortageValue: 0, balance: 0, differenceCount: 0, uncounted: 0 })
  })

  it('sorts by absolute difference value, unvalued and equal lines after, and keeps the server order by default', () => {
    const unvalued = line({ id: 'unvalued', countedQty: '50', expectedQtySnapshot: '10', unitCost: null })
    const lines = [small, unvalued, short, over]
    expect(sortLines(lines, 'value').map((l) => l.id)).toEqual(['short', 'over', 'small', 'unvalued'])
    expect(sortLines(lines, 'default').map((l) => l.id)).toEqual(['small', 'unvalued', 'short', 'over'])
  })
})

describe('isAssumedZero (AUT-2368)', () => {
  const entry = (assumedZero: boolean) => ({ id: 'e', quantity: '0', countedAt: '2026-12-05T08:00:00.000Z', createdAt: '2026-12-05T08:00:00.000Z', countedByUserId: 'u1', countedByUserName: 'Ana', installationId: null, assumedZero, ledgerSeqAtCount: '1' })
  it('is true when the latest entry was assumed as 0', () => {
    expect(isAssumedZero({ entries: [entry(false), entry(true)] })).toBe(true)
  })
  it('stays false for a real 0 count, a recount after the assumption and no entries', () => {
    expect(isAssumedZero({ entries: [entry(false)] })).toBe(false)
    expect(isAssumedZero({ entries: [entry(true), entry(false)] })).toBe(false)
    expect(isAssumedZero({ entries: [] })).toBe(false)
  })
})

describe('uncountedStagedLines (AUT-3153)', () => {
  it('returns only uncounted lines with staged parts', () => {
    const lines = [
      line({ id: 'bin-open', countedQty: null, hasStagedParts: false }),
      line({ id: 'tote-open', countedQty: null, hasStagedParts: true }),
      line({ id: 'tote-counted', countedQty: '2', hasStagedParts: true }),
    ]
    expect(uncountedStagedLines(lines).map((l) => l.id)).toEqual(['tote-open'])
  })
})

describe('lineDifference for lines left out of posting (AUT-3152)', () => {
  it('shows no difference for a line sent to a recount without a server figure', () => {
    expect(lineDifference({ countedQty: '2', expectedQtySnapshot: '6', bookingDifference: null, recountRequested: true })).toBeNull()
  })
})
