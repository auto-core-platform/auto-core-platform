import { describe, expect, it } from 'vitest'
import { isAboveWalkInLimit } from './useWalkInSaleDraft'

const line = (unit_price: number, tax_rate: number) => ({ description: 'x', quantity: 1, unit_price, tax_rate })

describe('walk-in limit on the gross total', () => {
  it.each([
    [333.33, 20, '400.00', false], // gross 400,00
    [333.34, 20, '400.00', true], // gross 400,01
    [210.08, 19, '250.00', false], // gross 250,00
    [210.09, 19, '250.00', true], // gross 250,01
  ])('net %s at %s %% against %s: above %s', (net, rate, limit, above) => {
    expect(isAboveWalkInLimit([line(net, rate)], limit)).toBe(above)
  })
})
