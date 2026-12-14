import { describe, expect, it } from 'vitest'
import { normalizePickItems, type WorkshopPickDrawerLine } from './pick-quantities'

const line = (openQuantity: number, unit: string | null = 'pcs') =>
  ({ workshopTaskLineItemId: 'l1', itemNo: 'OIL-1', openQuantity, unit }) as WorkshopPickDrawerLine
const t = {
  invalid: (itemNo: string) => `invalid ${itemNo}`,
  invalidDecimal: (itemNo: string) => `invalidDecimal ${itemNo}`,
  exceedsOpen: (v: { itemNo: string; requested: string; open: string }) => `${v.itemNo} ${v.requested}/${v.open}`,
}

describe('normalizePickItems', () => {
  it('collects quantities up to the open quantity and skips empty or zero lines', () => {
    expect(normalizePickItems([line(2)], { l1: '2' }, t)).toEqual({
      items: [{ workshopTaskLineItemId: 'l1', quantity: 2 }],
      error: null,
    })
    expect(normalizePickItems([line(2)], { l1: '0' }, t).items).toEqual([])
    expect(normalizePickItems([line(2)], { l1: '' }, t).items).toEqual([])
  })

  it('names part, entered and open quantity and offers the whole open quantity', () => {
    expect(normalizePickItems([line(2)], { l1: '5' }, t).overLine).toEqual({
      lineId: 'l1',
      available: 2,
      text: 'OIL-1 5/2',
    })
  })

  it('offers no quantity when a fraction is open', () => {
    expect(normalizePickItems([line(1.5, 'l')], { l1: '2' }, t).overLine?.available).toBeNull()
  })

  it('reports an unparsable quantity', () => {
    expect(normalizePickItems([line(2)], { l1: 'x' }, t).error).toBe('invalid OIL-1')
  })
})
