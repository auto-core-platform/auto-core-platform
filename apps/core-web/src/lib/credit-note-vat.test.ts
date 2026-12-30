import { describe, expect, it } from 'vitest'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import { creditNoteVatPerRate } from './credit-note-vat'

type Items = CreditNoteResponseDto['items']
const items = (...lines: Array<[rate: string, net: string, tax: string]>) =>
  lines.map(([tax_rate, net, tax], index) => ({ id: `i-${index}`, snapshot: { tax_rate, net, tax } })) as unknown as Items

describe('creditNoteVatPerRate', () => {
  it('adds up the stored VAT per rate, highest rate first', () => {
    expect(creditNoteVatPerRate({ items: items(['10.00', '1.45', '0.15'], ['20.00', '42.50', '8.50'], ['20.00', '-5.50', '-1.10']), totalTax: '7.55' })).toEqual([
      { rate: 20, tax: 7.4 },
      { rate: 10, tax: 0.15 },
    ])
  })

  it.each([
    ['the lines miss the VAT of the document by a cent', items(['20.00', '42.50', '8.50']), '8.51'],
    [
      'two rates are off by a cent in opposite directions',
      items(['20.00', '1.02', '0.20'], ['20.00', '1.02', '0.20'], ['10.00', '1.05', '0.11'], ['10.00', '1.05', '0.11']),
      '0.62',
    ],
    ['a line has no stored amounts', [...items(['20.00', '42.50', '8.50']), { snapshot: null }] as Items, '8.50'],
    ['there is no line', items(), '0.00'],
  ])('gives nothing when %s', (_name, lines, totalTax) => {
    expect(creditNoteVatPerRate({ items: lines, totalTax })).toBeNull()
  })
})
