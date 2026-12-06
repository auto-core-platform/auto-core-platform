import { describe, expect, it } from 'vitest'
import { normalizeAmount, validateManualAmount } from './useBankManualMatch'

describe('manual bank match amount (AUT-1314)', () => {
  it('normalizes comma and dot decimals to two places', () => {
    expect(normalizeAmount('47,4')).toBe('47.40')
    expect(normalizeAmount(' 120.00 ')).toBe('120.00')
    expect(normalizeAmount('12,345')).toBeNull()
    expect(normalizeAmount('abc')).toBeNull()
  })

  it('rejects empty, zero and over-limit amounts but allows the exact limit', () => {
    expect(validateManualAmount('', '50.00')).toBe('invalid')
    expect(validateManualAmount('0', '50.00')).toBe('invalid')
    expect(validateManualAmount('50,01', '50.00')).toBe('tooHigh')
    expect(validateManualAmount('50,00', '50.00')).toBeNull()
    expect(validateManualAmount('10', '50.00')).toBeNull()
  })
})
