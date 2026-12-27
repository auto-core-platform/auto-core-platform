import { describe, expect, it } from 'vitest'
import type { PurchaseOrderItem } from '@/api/types'
import { findScannedLines, matchesQuery, pickScanLine, targetBinOf } from './receive-scan'

const line = (id: string, sku: string, over: Partial<PurchaseOrderItem> = {}) =>
  ({
    id,
    catalog_item_id: `cat-${id}`,
    catalog_item: { sku, name: `Teil ${id}`, ean: null },
    quantity: 2,
    quantity_received: 0,
    ...over,
  }) as PurchaseOrderItem

describe('AUT-3300 receive scan', () => {
  it('prefers the exact part number over one that only matches without separators', () => {
    const items = [line('a', 'AB-1'), line('b', 'AB1')]
    expect(findScannedLines(items, 'ab1').map((item) => item.id)).toEqual(['b'])
    expect(findScannedLines(items, 'A B 1').map((item) => item.id)).toEqual(['a', 'b'])
    expect(findScannedLines(items, '  ')).toEqual([])
    expect(findScannedLines(items, '--')).toEqual([])
  })

  it('counts on the next line that still expects goods, then over-delivers the last one', () => {
    const items = [line('a', 'AB1'), line('b', 'AB1')]
    expect(pickScanLine(items, {})?.id).toBe('a')
    expect(pickScanLine(items, { a: 2 })?.id).toBe('b')
    expect(pickScanLine(items, { a: 2, b: 2 })?.id).toBe('b')
    expect(pickScanLine([line('c', 'X', { quantity_received: 2 })], {})).toBeNull()
  })

  it('searches part number, name and EAN', () => {
    const item = line('a', '04E-115 561', { catalog_item: { sku: '04E-115 561', name: 'Ölfilter', ean: '400111' } as never })
    expect(['04e115', 'ölfil', '400111', ''].every((query) => matchesQuery(item, query))).toBe(true)
    expect(matchesQuery(item, 'brems')).toBe(false)
  })

  it('knows no target while the warehouse is unchosen', () => {
    const targets = {
      warehouses: [
        { warehouseId: 'w1', generalBinCode: 'W1-GEN' },
        { warehouseId: 'w2', generalBinCode: 'W2-GEN' },
      ],
      bins: [{ catalogItemId: 'cat-a', warehouseId: 'w2', locationId: 'bin', code: 'A-1' }],
    }
    const item = line('a', 'AB1')
    expect(targetBinOf(item, targets, '')).toBeNull()
    expect(targetBinOf(item, targets, 'w1')).toEqual({ code: 'W1-GEN' })
    expect(targetBinOf(item, targets, 'w2')).toEqual({ locationId: 'bin', code: 'A-1' })
  })
})
