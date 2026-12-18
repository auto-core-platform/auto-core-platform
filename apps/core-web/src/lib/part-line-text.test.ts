import { describe, expect, it } from 'vitest'
import { partBrandDescription, stripLeadingNoBrand } from './part-line-text'

describe('part line text', () => {
  it('joins brand and description only with a brand', () => {
    expect(partBrandDescription('ZF', 'Bremsbelag')).toBe('ZF · Bremsbelag')
    expect(partBrandDescription(null, 'Bremsbelag')).toBe('Bremsbelag')
    expect(partBrandDescription('', 'Bremsbelag')).toBe('Bremsbelag')
  })

  it('strips only a leading "N/A · " prefix', () => {
    expect(stripLeadingNoBrand('N/A · Bremsbelag')).toBe('Bremsbelag')
    expect(stripLeadingNoBrand('Bremsbelag N/A · vorn')).toBe('Bremsbelag N/A · vorn')
    expect(stripLeadingNoBrand('ZF · Bremsbelag')).toBe('ZF · Bremsbelag')
  })
})
