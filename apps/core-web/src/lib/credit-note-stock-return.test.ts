import { describe, expect, it } from 'vitest'
import { buildStockReturnPath, getStockReturnLines, getStockReturnProgress } from './credit-note-stock-return'

const invoice = {
  items: [
    { id: 'l1', description: 'Kindersitz', quantity: '1', unit_price: '50', tax_rate: 20, catalog_item_id: 'cat-1' },
    { id: 'l2', description: 'Arbeit', quantity: '1', unit_price: '50', tax_rate: 20, catalog_item_id: null },
  ],
}
const note = (items: Array<[string, string]>) => ({
  items: items.map(([originalInvoiceItemId, quantity], i) => ({ id: `c${i}`, originalInvoiceItemId, quantity, snapshot: null })),
})

describe('credit-note stock return', () => {
  it('returns only catalog-bound lines', () => {
    expect(getStockReturnLines(note([['l1', '1'], ['l2', '1']]), invoice)).toEqual([
      { itemId: 'cat-1', description: 'Kindersitz', quantity: '1' },
    ])
  })
  it('returns nothing for labour-only notes or a missing invoice', () => {
    expect(getStockReturnLines(note([['l2', '1']]), invoice)).toEqual([])
    expect(getStockReturnLines(note([['l1', '1']]), undefined)).toEqual([])
  })
  it('sums several lines of one item without float noise', () => {
    const twoLines = {
      items: [
        { id: 'l1', description: 'Kindersitz', quantity: '1', unit_price: '50', tax_rate: 20, catalog_item_id: 'cat-1' },
        { id: 'l3', description: 'Kindersitz', quantity: '1', unit_price: '50', tax_rate: 20, catalog_item_id: 'cat-1' },
      ],
    }
    expect(getStockReturnLines(note([['l1', '0.1'], ['l3', '0.2']]), twoLines)).toEqual([
      { itemId: 'cat-1', description: 'Kindersitz', quantity: '0.3' },
    ])
  })
  it('builds a prefilled ledger path', () => {
    expect(buildStockReturnPath({ itemId: 'cat-1', quantity: '2' }, 'cn-1')).toBe(
      '/inventory/cat-1/ledger?receive=1&quantity=2&creditNote=cn-1',
    )
  })
  it('reads the booked state of a line and stays unknown without the server answer', () => {
    const status = {
      creditNumber: 'CN-1',
      lines: [{ itemId: 'cat-1', creditedQuantity: '2', bookedQuantity: '0', remainingQuantity: '2', lastBookedAt: null }],
    }
    expect(getStockReturnProgress({ itemId: 'cat-1' }, status)).toEqual({ booked: null, remaining: '2', lastBookedAt: null })
    expect(getStockReturnProgress({ itemId: 'cat-1' }, undefined)).toBeUndefined()
  })
})
