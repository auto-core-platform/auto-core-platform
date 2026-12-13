import { describe, expect, it } from 'vitest'
import { pickerlFieldForServerCode, pickerlYearOptions, validatePickerlForm } from './pickerl-form-validation'

const NOW = new Date(2026, 11, 12)

describe('validatePickerlForm', () => {
  const valid = { inspectedOn: '2026-12-06', dueYear: '2028', dueMonth: '12' }

  it('accepts a valid form', () => {
    expect(validatePickerlForm(valid, NOW)).toEqual({})
  })

  it.each(['', '13', '0', 'abc'])('rejects month "%s" at the month field', (dueMonth) => {
    expect(validatePickerlForm({ ...valid, dueMonth }, NOW)).toEqual({ dueMonth: 'dueMonthRequired' })
  })

  it('rejects an empty year', () => {
    expect(validatePickerlForm({ ...valid, dueYear: '' }, NOW)).toEqual({ dueYear: 'dueYearRequired' })
  })

  it('rejects a plaque month before the inspection month', () => {
    expect(validatePickerlForm({ ...valid, dueYear: '2026', dueMonth: '5' }, NOW)).toEqual({
      dueMonth: 'INSPECTION_RECORD_PLAKETTE_BEFORE_INSPECTION',
    })
  })

  it('rejects an inspection date in the future and an empty one', () => {
    expect(validatePickerlForm({ ...valid, inspectedOn: '2026-12-13' }, NOW).inspectedOn).toBe(
      'INSPECTION_RECORD_INSPECTED_ON_IN_FUTURE',
    )
    expect(validatePickerlForm({ ...valid, inspectedOn: '' }, NOW).inspectedOn).toBe('inspectedOnRequired')
  })
})

describe('pickerlYearOptions', () => {
  it('lists the inspection year to +4 and keeps an outside current value', () => {
    expect(pickerlYearOptions('2026-12-06', '2027')).toEqual(['2026', '2027', '2028', '2029', '2030'])
    expect(pickerlYearOptions('2026-12-06', '2035')).toContain('2035')
  })
})

describe('pickerlFieldForServerCode', () => {
  it('maps business-rule codes to their field', () => {
    expect(pickerlFieldForServerCode('INSPECTION_RECORD_INSPECTED_ON_IN_FUTURE')).toBe('inspectedOn')
    expect(pickerlFieldForServerCode('INSPECTION_RECORD_PLAKETTE_BEFORE_INSPECTION')).toBe('dueMonth')
    expect(pickerlFieldForServerCode('HTTP_400')).toBeNull()
  })
})
