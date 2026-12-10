import { describe, expect, it } from 'vitest'
import { formatFuelPercent, formatOdometer, joinParts } from './loaner-print-sections'

describe('loaner print formatting', () => {
  it('formats km with thousands separator and unit (de-AT)', () => {
    expect(formatOdometer(15000)).toMatch(/^15[.\s]000 km$/)
    expect(formatOdometer(null)).toBeNull()
  })

  it('formats fuel as percent, keeps 0 visible', () => {
    expect(formatFuelPercent(0)).toMatch(/^0\s?%$/)
    expect(formatFuelPercent(80)).toMatch(/^80\s?%$/)
    expect(formatFuelPercent(undefined)).toBeNull()
  })

  it('joins only non-empty parts', () => {
    expect(joinParts(['Hauptstraße 12', null, ' ', '1010 Wien'])).toBe('Hauptstraße 12, 1010 Wien')
  })
})
