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

  it('finds words spread over vehicle, task and order number (AUT-2320)', () => {
    const rows = ['Bremsbeläge vorne erneuern', 'WO-2026-0051', 'W-57A', '2019 Audi A4']
    for (const q of ['Audi Bremse', 'audi  bremse', '0051 57a', 'bremse vorne audi']) {
      expect(matchesSearchFields(rows, q)).toBe(true)
    }
    expect(matchesSearchFields(['Klimaservice', 'W-1', '2020 Renault Clio'], 'Clio Klima')).toBe(true)
    expect(matchesSearchFields(rows, 'Audi Klima')).toBe(false)
    expect(matchesSearchFields(rows, 'Audi Bmw')).toBe(false)
  })

  it('stems plural words but keeps numbers and IDs exact (AUT-2320)', () => {
    expect(matchesSearchFields(['Bremsbeläge vorne'], 'Bremsen')).toBe(true)
  })

  it.each([
    [['WO-2026-0042'], 'WO-2026-0043'],
    [['W-7741UA'], 'W-7741UB'],
    [['06641234567'], '06641234568'],
    [['WBA12345678901234'], 'WBA12345678901235'],
  ])('does not match neighbouring ids: %j vs "%s"', (rows, q) => {
    expect(matchesSearchFields(rows, q)).toBe(false)
  })

  it('returns true for a blank query and false for no match', () => {
    expect(matchesSearchFields(fields, '  ')).toBe(true)
    expect(matchesSearchFields(fields, 'W 9999 XX')).toBe(false)
  })
})
