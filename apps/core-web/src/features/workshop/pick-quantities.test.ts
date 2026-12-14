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

  it('offers the whole units of a fractional open quantity, none below one', () => {
    expect(normalizePickItems([line(1.5, 'l')], { l1: '2' }, t).overLine?.available).toBe(1)
    expect(normalizePickItems([line(0.5, 'l')], { l1: '2' }, t).overLine?.available).toBeNull()
  })

  it('sends the pre-filled open quantity of a decimal line after a partial pick', () => {
    // 0.3 - 0.1 and 2.3 - 1.1 carry float error in the subtraction.
    expect(normalizePickItems([line(0.3 - 0.1, 'l')], { l1: '0.2' }, t)).toEqual({
      items: [{ workshopTaskLineItemId: 'l1', quantity: 0.2 }],
      error: null,
    })
    expect(normalizePickItems([line(2.3 - 1.1, 'l')], { l1: '1.2' }, t).overLine).toBeUndefined()
  })

  it('reports an unparsable quantity', () => {
    expect(normalizePickItems([line(2)], { l1: 'x' }, t).error).toBe('invalid OIL-1')
  })
})
