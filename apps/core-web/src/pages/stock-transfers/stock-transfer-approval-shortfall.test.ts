import { describe, expect, it } from 'vitest'
import type { StockTransfer } from '@/api/stock-transfers'
import { buildPartialApprovalQty, findApprovalShortfalls } from './stock-transfer-approval-shortfall'

function transfer(status: string, lines: Array<[string, string, string | null]>): StockTransfer {
  return {
    status,
    lines: lines.map(([id, requestedQty, availableQty]) => ({
      id,
      requestedQty,
      availableQty,
      sourceLocationId: null,
      availableByBin: availableQty ? [{ locationId: `bin-${id}`, qty: availableQty }] : [],
    })),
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
    expect(buildPartialApprovalQty(shortfalls)).toEqual({ a: '5' })
  })

  it('has no shortfall without availability data or after approval', () => {
    expect(findApprovalShortfalls(transfer('REQUESTED', [['a', '3.000', null]]))).toEqual([])
    expect(findApprovalShortfalls(transfer('APPROVED', [['a', '3.000', '1.000']]))).toEqual([])
  })

  it('compares against the total of the bins, shipping splits over them (AUT-3547)', () => {
    const split = {
      status: 'REQUESTED',
      lines: [
        {
          id: 'a',
          requestedQty: '6.000',
          availableQty: '5.000',
          sourceLocationId: null,
          availableByBin: [
            { locationId: 'bin-1', qty: '3.000' },
            { locationId: 'bin-2', qty: '2.000' },
          ],
        },
      ],
    } as unknown as StockTransfer
    const shortfalls = findApprovalShortfalls(split)
    expect(shortfalls.map((entry) => entry.available)).toEqual([5])
    expect(buildPartialApprovalQty(shortfalls)).toEqual({ a: '5' })
    expect(findApprovalShortfalls(split, { a: '5' })).toEqual([])
  })

  it('counts nothing when the line source bin holds no stock', () => {
    const fixed = {
      status: 'REQUESTED',
      lines: [
        {
          id: 'a',
          requestedQty: '2.000',
          availableQty: '6.000',
          sourceLocationId: 'bin-3',
          availableByBin: [
            { locationId: 'bin-1', qty: '4.000' },
            { locationId: 'bin-2', qty: '1.000' },
          ],
        },
      ],
    } as unknown as StockTransfer
    expect(findApprovalShortfalls(fixed).map((entry) => entry.available)).toEqual([0])
  })

  it('compares the typed approve quantity, not the requested one', () => {
    const data = transfer('REQUESTED', [['a', '100.000', '5.000']])
    expect(findApprovalShortfalls(data, { a: '5' })).toEqual([])
    expect(findApprovalShortfalls(data, { a: '8' }).map((entry) => entry.requested)).toEqual([8])
  })
})
