// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { compactSearchText, matchesSearchFields } from './search-normalize'

describe('compactSearchText', () => {
  it('drops spaces, hyphens and case', () => {
    expect(compactSearchText(' W-7741 ua ')).toBe('w7741ua')
  })
})

describe('matchesSearchFields', () => {
  const fields = ['Brake pads', 'WO-2026-0099', 'W-7741UA', '2019 Audi A4']

  it.each(['W-7741UA', 'W 7741 UA', 'w7741ua', 'W-7741-UA', '7741'])('finds the plate with "%s"', (q) => {
    expect(matchesSearchFields(fields, q)).toBe(true)
  })

  it('matches order numbers without separators', () => {
    expect(matchesSearchFields(fields, 'wo20260099')).toBe(true)
  })

  it('ANDs several words across fields', () => {
    expect(matchesSearchFields(fields, 'audi brake')).toBe(true)
    expect(matchesSearchFields(fields, 'audi bmw')).toBe(false)
  })

  it('returns true for a blank query and false for no match', () => {
    expect(matchesSearchFields(fields, '  ')).toBe(true)
    expect(matchesSearchFields(fields, 'W 9999 XX')).toBe(false)
  })
})
