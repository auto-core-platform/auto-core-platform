import { describe, expect, it } from 'vitest'

import {
  getAccountingProfileEditPath,
  getLegalEntityPath,
  parseLegalEntitySection,
} from './legal-entity-sections'

describe('legal entity sections', () => {
  it('builds the section path with entity id and section', () => {
    expect(getLegalEntityPath('le-1', 'branding')).toBe('/settings/legal-entities/le-1/branding')
  })

  it('falls back to invoice data for missing or unknown sections', () => {
    expect(parseLegalEntitySection(undefined)).toBe('invoice-data')
    expect(parseLegalEntitySection('nope')).toBe('invoice-data')
    expect(parseLegalEntitySection('accounting')).toBe('accounting')
  })

  it('links the accounting profile to the export settings of the same entity', () => {
    expect(getAccountingProfileEditPath('le-1')).toBe(
      '/settings/finance?subtab=accounting-export&legalEntityId=le-1',
    )
  })
})
