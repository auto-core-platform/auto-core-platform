import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { InvoiceCreditContextResponseDto } from '@/api/useCreditNotes'
import type { InvoiceItem } from '@/api/types'
import { useAmountCreditLines } from './use-amount-credit-lines'

const items = [
  { id: 'car', description: 'Ford Focus', tax_rate: '0' },
  { id: 'trade-in', description: 'Inzahlungnahme', tax_rate: '0' },
] as unknown as InvoiceItem[]

const rest = (originalItemId: string, net: string) => ({
  originalItemId,
  remainingQuantity: '1.000',
  remainingNet: net,
  remainingTax: '0.00',
  remainingGross: net,
})

const context = (car: string, tradeIn: string) =>
  ({ remainingLines: [rest('car', car), rest('trade-in', tradeIn)] }) as unknown as InvoiceCreditContextResponseDto

describe('useAmountCreditLines (AUT-2947)', () => {
  it.each([
    { name: 'margin invoice with trade-in caps at the invoice rest', margin: true, car: '16400.00', expected: ['11400.00'] },
    { name: 'margin invoice with nothing left offers no line', margin: true, car: '5000.00', expected: [] },
    { name: 'standard invoice keeps the line rest', margin: false, car: '16400.00', expected: ['16400.00'] },
  ])('$name', ({ margin, car, expected }) => {
    const data = context(car, '-5000.00')
    const { result } = renderHook(() => useAmountCreditLines(true, true, data, items, margin))
    expect(result.current.lines.map((line) => line.remainingNet)).toEqual(expected)
  })
})
