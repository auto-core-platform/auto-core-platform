import { describe, expect, it } from 'vitest'
import { locationCodeCharsError, locationRequiredErrors, upperCaseLocationCode } from './location-text-field'

describe('location code format (AUT-2565)', () => {
  it('upper-cases typed codes', () => {
    expect(upperCaseLocationCode('vie-bin-01')).toBe('VIE-BIN-01')
  })

  it.each(['ä!', 'A B', 'a_1', 'fach 3 ä!'])('flags %j', code => {
    expect(locationCodeCharsError(code)).toBe('LOCATION_CODE_INVALID_CHARS')
  })

  it.each(['vie-bin-01', 'WH-001', '7'])('accepts %j', code => {
    expect(locationCodeCharsError(code)).toBeUndefined()
  })

  it('keeps an unchanged legacy code editable but flags a changed one', () => {
    expect(locationCodeCharsError('ALT CODE Ä', 'ALT CODE Ä')).toBeUndefined()
    expect(locationRequiredErrors({ name: 'N', code: 'ALT CODE Ä' }, 'ALT CODE Ä')).toEqual({})
    expect(locationRequiredErrors({ name: 'N', code: 'NEU Ä' }, 'ALT CODE Ä')).toEqual({ code: 'LOCATION_CODE_INVALID_CHARS' })
  })

  it('still reports a blank code as required', () => {
    expect(locationRequiredErrors({ name: 'N', code: ' ' })).toEqual({ code: 'LOCATION_FIELD_BLANK' })
  })
})
