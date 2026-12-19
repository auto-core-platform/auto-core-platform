import { describe, expect, it } from 'vitest'
import { formatCountryName } from './customer-country'

describe('formatCountryName (AUT-2676)', () => {
  it('shows the country name for a code, in the UI language', () => {
    expect(formatCountryName('AT', 'de')).toBe('Österreich')
    expect(formatCountryName('at', 'en')).toBe('Austria')
  })

  it('keeps free text as typed', () => {
    expect(formatCountryName('Österreich', 'de')).toBe('Österreich')
    expect(formatCountryName('ZZZ', 'de')).toBe('ZZZ')
  })
})
