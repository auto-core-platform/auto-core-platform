import { describe, expect, it } from 'vitest'
import { outstandingQty, receiptProgress } from './stock-transfer-progress'

const lines = (shippedQty: string, receivedQty: string, returnedQty: string) => [
  { shippedQty, receivedQty, returnedQty },
]
type Input = Parameters<typeof receiptProgress>[0]
const transfer = (status: string, l: ReturnType<typeof lines>) => ({ status, lines: l }) as unknown as Input

describe('receiptProgress', () => {
  it('flags a shipped transfer with received goods as partial', () => {
    expect(receiptProgress(transfer('SHIPPED', lines('3', '2', '0')))).toBe('PARTIAL')
  })
  it('keeps a shipped transfer without bookings plain', () => {
    expect(receiptProgress(transfer('SHIPPED', lines('3', '0', '0')))).toBeNull()
  })
  it('flags a completed transfer with returned goods as difference', () => {
    expect(receiptProgress(transfer('COMPLETED', lines('3', '2.5', '0.5')))).toBe('DIFFERENCE')
  })
  it('keeps a fully received transfer plain', () => {
    expect(receiptProgress(transfer('COMPLETED', lines('3', '3', '0')))).toBeNull()
  })
  it('computes the open quantity', () => {
    expect(outstandingQty(lines('3', '2', '0.5')[0])).toBe(0.5)
  })
})
