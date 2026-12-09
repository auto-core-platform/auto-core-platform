import { describe, expect, it } from 'vitest'
import type { StockTransfer } from '@/api/stock-transfers'
import { buildPartialApprovalLines, findApprovalShortfalls } from './stock-transfer-availability'

function transfer(status: string, lines: Array<[string, string, string | null]>): StockTransfer {
  return {
    status,
    lines: lines.map(([id, requestedQty, availableQty]) => ({ id, requestedQty, availableQty })),
  } as unknown as StockTransfer
}

describe('stock transfer availability (AUT-1671)', () => {
  it('flags requested positions above the available stock', () => {
    const data = transfer('REQUESTED', [
      ['a', '100.000', '5.000'],
      ['b', '2.000', '9.000'],
    ])
    const shortfalls = findApprovalShortfalls(data)
    expect(shortfalls.map((entry) => entry.line.id)).toEqual(['a'])
    expect(buildPartialApprovalLines(data, shortfalls)).toEqual([
      { id: 'a', approvedQty: 5 },
      { id: 'b', approvedQty: 2 },
    ])
  })

  it('has no shortfall without availability data or after approval', () => {
    expect(findApprovalShortfalls(transfer('REQUESTED', [['a', '3.000', null]]))).toEqual([])
    expect(findApprovalShortfalls(transfer('APPROVED', [['a', '3.000', '1.000']]))).toEqual([])
  })
})
