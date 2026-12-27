import { describe, expect, it } from 'vitest'
import { conflictingDayCount } from './payment-terms-text'

describe('conflictingDayCount (AUT-3404)', () => {
  it.each([
    ['Zahlbar in 14 Tagen.', '30', 14],
    ['Zahlbar binnen 14 Tage netto', '30', 14],
    ['14-tägiges Zahlungsziel', '30', 14],
    ['Payable within 14 days.', '30', 14],
    ['Zahlbar in 1 Tag.', '7', 1],
  ])('names the other day count in %j at %s days', (text, days, named) => {
    expect(conflictingDayCount(text, days)).toBe(named)
  })

  it.each([
    ['Zahlbar in 14 Tagen.', '14'],
    ['2 % Skonto binnen 8 Tagen, netto 30 Tage.', '30'],
    ['Netto {tage} Tage, 2 % Skonto binnen 8 Tagen.', '30'],
    ['Net {days} days.', '30'],
    ['Zahlbar sofort ohne Abzug.', '14'],
    ['', '14'],
    ['Zahlbar in 14 Tagen.', ''],
    ['Zahlbar in 14 Tagen.', 'x'],
  ])('stays quiet for %j at %j days', (text, days) => {
    expect(conflictingDayCount(text, days)).toBeNull()
  })
})
