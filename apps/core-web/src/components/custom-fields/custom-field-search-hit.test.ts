import { describe, expect, it } from 'vitest'
import type { CustomFieldDefinition } from '@/api/custom-fields'
import { customFieldSearchHit } from './custom-field-search-hit'

const definition = (overrides: Partial<CustomFieldDefinition>) =>
  ({ key: 'flotte', label: 'Flotte', searchable: true, archived: false, ...overrides }) as CustomFieldDefinition

const values = { flotte: 'Fuhrpark West', notiz: 'Referat Nord', alt: 'Fuhrpark West' }
const definitions = [
  definition({ key: 'alt', label: 'Alt', archived: true }),
  definition({ key: 'notiz', label: 'Notiz', searchable: false }),
  definition({}),
]

describe('customFieldSearchHit', () => {
  it('names the first marked, active field that contains the term', () => {
    expect(customFieldSearchHit(definitions, values, ' fuhrpark ')).toBe('Flotte: Fuhrpark West')
  })

  it.each([
    ['an unmarked field', values, 'Referat Nord'],
    ['an empty search', values, '  '],
    ['a row without custom fields', undefined, 'Fuhrpark'],
  ])('shows nothing for %s', (_case, row, search) => {
    expect(customFieldSearchHit(definitions, row, search)).toBeUndefined()
  })
})
