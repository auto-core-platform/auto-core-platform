import { describe, expect, it } from 'vitest'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import { creditNoteVatPerRate } from './credit-note-vat'

type Items = CreditNoteResponseDto['items']
const items = (...taxes: Array<[rate: string, tax: string]>) =>
  taxes.map(([tax_rate, tax], index) => ({ id: `i-${index}`, snapshot: { tax_rate, tax } })) as unknown as Items

describe('creditNoteVatPerRate', () => {
  it('adds up the stored VAT per rate, highest rate first', () => {
    expect(creditNoteVatPerRate({ items: items(['10.00', '0.15'], ['20.00', '8.50'], ['20.00', '-1.10']), totalTax: '7.55' })).toEqual([
      { rate: 20, tax: 7.4 },
      { rate: 10, tax: 0.15 },
    ])
  })

  it.each([
    ['the lines miss the VAT of the document by a cent', items(['20.00', '8.50']), '8.51'],
    ['a line has no stored amounts', [...items(['20.00', '8.50']), { snapshot: null }] as Items, '8.50'],
    ['there is no line', items(), '0.00'],
  ])('gives nothing when %s', (_name, lines, totalTax) => {
    expect(creditNoteVatPerRate({ items: lines, totalTax })).toBeNull()
  })
})
