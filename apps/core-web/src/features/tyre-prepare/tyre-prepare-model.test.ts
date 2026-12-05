import { describe, expect, it } from 'vitest'

import type { TyrePrepareItem } from '@/api/tyre-prepare'
import { PREPARE_PRINT_CSS } from './tyre-prepare-print-css'
import { countOpen, countUrgentOpen, formatPrepareBin, sortPrepareItems, stepPrepareDate } from './tyre-prepare-model'

function row(overrides: Partial<TyrePrepareItem>): TyrePrepareItem {
  return {
    workshopOrderId: 'o',
    orderNumber: 'WA-1',
    scheduledStartAt: '2026-12-07T08:00:00.000Z',
    customerName: 'K',
    tyreSetId: 's',
    setLabel: 'W',
    season: 'WINTER',
    dotWarning: false,
    setSource: 'ORDER_LINK',
    prepared: false,
    ...overrides,
  }
}

describe('tyre prepare model', () => {
  it('sorts by Regal · Fach with natural numbers and unbinned sets last', () => {
    const sorted = sortPrepareItems(
      [row({ orderNumber: 'c' }), row({ orderNumber: 'b', locationCode: 'R10', binLabel: 'F1' }), row({ orderNumber: 'a', locationCode: 'R2', binLabel: 'F1' })],
      'bin',
    )
    expect(sorted.map((entry) => entry.orderNumber)).toEqual(['a', 'b', 'c'])
  })

  it('sorts by time', () => {
    const sorted = sortPrepareItems(
      [row({ orderNumber: 'late', scheduledStartAt: '2026-12-07T15:00:00.000Z' }), row({ orderNumber: 'early', scheduledStartAt: '2026-12-07T06:00:00.000Z' })],
      'time',
    )
    expect(sorted.map((entry) => entry.orderNumber)).toEqual(['early', 'late'])
  })

  it('formats the bin and counts open and urgent rows', () => {
    expect(formatPrepareBin(row({ locationCode: 'R1', binLabel: 'F2' }), '—')).toBe('R1 · F2')
    expect(formatPrepareBin(row({}), '—')).toBe('—')
    const rows = [row({ worstStatus: 'URGENT' }), row({ worstStatus: 'URGENT', prepared: true }), row({ worstStatus: 'GOOD' })]
    expect(countOpen(rows)).toBe(2)
    expect(countUrgentOpen(rows)).toBe(1)
  })

  it('steps the picker by one day across a month end', () => {
    expect(stepPrepareDate('2026-12-31', 1)).toBe('2027-01-01')
    expect(stepPrepareDate('2026-12-07', -1)).toBe('2026-12-06')
  })
})

describe('tyre prepare print CSS', () => {
  it('WHEN the print view is opened THEN it is A4 without browser header/footer and shows only the sheet', () => {
    expect(PREPARE_PRINT_CSS).toContain('@page { size: A4; margin: 0; }')
    expect(PREPARE_PRINT_CSS).toContain('body * { visibility: hidden; }')
    expect(PREPARE_PRINT_CSS).toContain('#prepare-print-sheet, #prepare-print-sheet * { visibility: visible; }')
    expect(PREPARE_PRINT_CSS).toContain('.prepare-print-actions { display: none !important; }')
  })
})
