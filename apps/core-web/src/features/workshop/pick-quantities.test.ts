import { describe, expect, it } from 'vitest'
import { overOpenLineError, type WorkshopPickDrawerLine } from './pick-quantities'

const line = (openQuantity: number) =>
  ({ workshopTaskLineItemId: 'l1', itemNo: 'OIL-1', openQuantity }) as WorkshopPickDrawerLine
const text = (v: { itemNo: string; requested: string; open: string }) => `${v.itemNo} ${v.requested}/${v.open}`

describe('overOpenLineError', () => {
  it('returns nothing up to the open quantity', () => {
    expect(overOpenLineError(line(2), 2, text)).toBeNull()
  })

  it('names part, entered and open quantity and offers the whole open quantity', () => {
    expect(overOpenLineError(line(2), 5, text)).toEqual({ lineId: 'l1', available: 2, text: 'OIL-1 5/2' })
  })

  it('offers no quantity when nothing or a fraction is open', () => {
    expect(overOpenLineError(line(0), 1, text)?.available).toBeNull()
    expect(overOpenLineError(line(1.5), 2, text)?.available).toBeNull()
  })
})
