import { describe, expect, it } from 'vitest'

import { createVendorSearchFilter } from './vendor-search-match'

const hella = ['Hella Parts', 'VEND-HEL', 'KD-55']
const helle = ['Helle Teile']
const mahle = ['Mahle Größer']

const found = (search: string, rows: string[][]) => {
  const filter = createVendorSearchFilter(rows)
  return rows.filter((row) => filter('', search, row) > 0).map((row) => row[0])
}

describe('createVendorSearchFilter (AUT-3296)', () => {
  it.each(['Helle', 'parts hella', 'PARTS-HELLA', 'vend hel', 'VENDHEL', 'kd55'])('finds Hella Parts by "%s"', (search) => {
    expect(found(search, [hella, mahle])).toEqual(['Hella Parts'])
  })

  it('shows similar names only when nothing matches literally', () => {
    expect(found('helle', [hella, helle])).toEqual(['Helle Teile'])
  })

  it('forgives no typo in numbers and keeps every row for an empty search', () => {
    expect(found('KD-56', [hella, mahle])).toEqual([])
    expect(found('  ', [hella, mahle])).toHaveLength(2)
  })

  it.each(['DOE123', 'do-e123', 'DO E 123'])('finds the number "DO-E 123" by "%s"', (search) => {
    expect(found(search, [['Nord', 'DO-E 123'], mahle])).toEqual(['Nord'])
  })

  it.each(['PO-2026-0260', 'PO 2026 0260'])('does not find the number "PO-2026-0261" by "%s"', (search) => {
    expect(
      found(search, [
        ['Nord', 'PO-2026-0261'],
        ['Süd', 'PO-2026-0260'],
      ]),
    ).toEqual(['Süd'])
  })

  it('finds "Ölfilter Huber" by "Filter Öl"', () => {
    expect(found('Filter Öl', [['Ölfilter Huber'], mahle])).toEqual(['Ölfilter Huber'])
  })

  it('treats umlaut spellings as equal', () => {
    expect(found('groesser', [hella, mahle])).toEqual(['Mahle Größer'])
  })
})
