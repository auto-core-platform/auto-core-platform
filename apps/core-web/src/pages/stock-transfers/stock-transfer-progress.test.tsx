import { describe, expect, it } from 'vitest'
import { outstandingQty, receiptProgress } from './stock-transfer-progress'

type Qty = [shipped: string, received: string, returned: string]
const transfer = (status: string, [shippedQty, receivedQty, returnedQty]: Qty) => ({
  status,
  lines: [{ shippedQty, receivedQty, returnedQty }],
})

describe('receiptProgress', () => {
  it.each([
    ['SHIPPED', ['3', '2', '0'], 'PARTIAL'],
    ['SHIPPED', ['3', '0', '0'], null],
    ['COMPLETED', ['3', '2.5', '0.5'], 'DIFFERENCE'],
    ['COMPLETED', ['3', '3', '0'], null],
    ['APPROVED', ['0', '0', '0'], null],
  ] as [string, Qty, string | null][])('%s with shipped/received/returned %j gives %s', (status, qty, expected) => {
    expect(receiptProgress(transfer(status, qty) as Parameters<typeof receiptProgress>[0])).toBe(expected)
  })

  it('computes the open quantity', () => {
    expect(outstandingQty({ shippedQty: '3', receivedQty: '2', returnedQty: '0.5' })).toBe(0.5)
  })

  it('leaves no float remainder on a finished line', () => {
    expect(outstandingQty({ shippedQty: '0.8', receivedQty: '0.7', returnedQty: '0.1' })).toBe(0)
  })
})
