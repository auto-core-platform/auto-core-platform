import { describe, expect, it } from 'vitest'
import { fileQuantityIn } from './file-quantity'

describe('quantity of the file in the unit of the order (AUT-4302)', () => {
  it.each([
    ['2', 'H87', 'pcs', 2],
    ['2', 'C62', 'Stk.', 2],
    ['500', 'MLT', 'l', 0.5],
    ['-3', 'EA', 'pcs', 3],
    ['2', 'XPK', 'pcs', null],
    ['2', 'H87', 'l', null],
    ['0.5', 'GRM', 'kg', null],
    ['0', 'H87', 'pcs', null],
    ['100000', 'H87', 'pcs', null],
    [null, 'H87', 'pcs', null],
    ['2', null, 'pcs', null],
  ])('WHEN the file says %s %s and the order line is in %s THEN it is %s', (fileQuantity, fileUnitCode, unit, expected) => {
    expect(fileQuantityIn({ fileQuantity, fileUnitCode }, unit)).toBe(expected)
  })
})
