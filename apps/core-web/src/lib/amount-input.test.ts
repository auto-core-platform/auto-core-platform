import { describe, expect, it } from 'vitest'

import { amountToText, readAmount } from './amount-input'
import { parseIntegerInput } from './euro-input'

describe('amount input', () => {
  it('tells empty from unreadable', () => {
    expect(readAmount('  ')).toBeNull()
    expect(readAmount('1,200.50')).toBeUndefined()
    expect(readAmount('1.200')).toBe(1200)
  })

  it('writes stored amounts with thousand dot and two decimals', () => {
    expect(amountToText(1200)).toBe('1.200,00')
    expect(amountToText('12.35')).toBe('12,35')
    expect(amountToText(null)).toBe('')
  })

  it('reads whole numbers with a thousand dot, never a fraction', () => {
    expect(parseIntegerInput(' 1.200 ')).toBe(1200)
    expect(parseIntegerInput('1200')).toBe(1200)
    expect(parseIntegerInput('1,5')).toBeNull()
    expect(parseIntegerInput('1.2')).toBeNull()
  })
})
