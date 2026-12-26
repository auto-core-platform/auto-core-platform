import { describe, expect, it } from 'vitest'
import type { InventoryCountLine } from '@/api/inventory-counts'
import { buildInventoryProtocolRows, inventoryProtocolFileName } from './inventory-count-export'

const labels = { header: ['Platz', 'SKU'], plus: 'Plus', minus: 'Minus', balance: 'Saldo', sources: { AVG: 'Ø-EK' } }

function line(overrides: Partial<InventoryCountLine>): InventoryCountLine {
  return {
    id: 'l', catalogItemId: 'c', sku: 'S', itemName: 'Item', locationId: 'x', locationCode: 'A1',
    expectedQtySnapshot: '10', countedQty: '12', unitCost: '5.5', unitCostSource: 'AVG', bookingDifference: null,
    addedOnScanner: false, addedOnWeb: false, recountRequested: false, implausible: false, entries: [],
    ...overrides,
  } as InventoryCountLine
}

describe('buildInventoryProtocolRows', () => {
  it('writes decimal commas, the last counter and totals over all lines', () => {
    const rows = buildInventoryProtocolRows(
      {
        lines: [
          line({ entries: [{ id: 'e1', quantity: '11', countedAt: '2026-12-05T08:00:00.000Z', createdAt: '2026-12-05T08:00:00.000Z', countedByUserName: 'Ana', assumedZero: false, ledgerSeqAtCount: '1' }, { id: 'e2', quantity: '12', countedAt: '2026-12-05T09:00:00.000Z', createdAt: '2026-12-05T09:00:00.000Z', countedByUserName: 'Ben', assumedZero: false, ledgerSeqAtCount: '2' }] }),
          line({ id: 'm', countedQty: '8', unitCost: '3' }),
          line({ id: 'u', countedQty: null }),
        ],
      },
      labels,
    )
    expect(rows).toHaveLength(1 + 3 + 3)
    expect(rows[1].slice(3, 10)).toEqual(['10', '12', '2', '5,50', '11,00', 'Ø-EK', 'Ben'])
    expect(rows[2][7]).toBe('-6,00')
    expect(rows[3].slice(3, 8)).toEqual(['10', '', '', '5,50', ''])
    expect(rows.slice(-3).map((row) => [row[2], row[7]])).toEqual([['Plus', '11,00'], ['Minus', '-6,00'], ['Saldo', '5,00']])
  })

  it('leaves blind-count expected empty and uses the booked difference', () => {
    const [, row] = buildInventoryProtocolRows({ lines: [line({ expectedQtySnapshot: null, bookingDifference: '-1' })] }, labels)
    expect(row[3]).toBe('')
    expect(row[5]).toBe('-1')
  })
})

describe('buildInventoryProtocolRows quantities and empty counts', () => {
  it('rounds fractional differences to the quantity scale', () => {
    const rows = buildInventoryProtocolRows({ lines: [line({ expectedQtySnapshot: '1.000', countedQty: '1.100' }), line({ expectedQtySnapshot: '2.000', countedQty: '2.300' })] }, labels)
    expect([rows[1][5], rows[2][5]]).toEqual(['0,1', '0,3'])
  })

  it('writes header and zero totals for a count without lines', () => {
    const rows = buildInventoryProtocolRows({ lines: [] }, labels)
    expect(rows).toHaveLength(4)
    expect(rows[3][7]).toBe('0,00')
  })
})

describe('buildInventoryProtocolRows without purchase prices', () => {
  it('leaves out unit value, difference value, source and the totals', () => {
    const rows = buildInventoryProtocolRows({ lines: [line({})] }, labels, false)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual(labels.header.filter((_, index) => ![6, 7, 8].includes(index)))
    expect(rows[1].join('|')).not.toContain('5,50')
    expect(rows[1]).toHaveLength(8)
  })
})

describe('inventoryProtocolFileName', () => {
  it('names number and effective date', () => {
    expect(inventoryProtocolFileName({ countNumber: 'IV-2026-0002', effectiveDate: '2026-12-06' })).toBe('inventur-IV-2026-0002-2026-12-06.csv')
  })
})
