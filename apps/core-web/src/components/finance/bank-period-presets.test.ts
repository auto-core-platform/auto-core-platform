import { describe, expect, it } from 'vitest'
import { activeBankPreset, bankPeriodForPreset } from './bank-period-presets'

const TODAY = new Date(2026, 0, 15)

describe('bank period presets', () => {
  it('resolves month, previous month (across the year boundary) and quarter', () => {
    expect(bankPeriodForPreset('month', TODAY)).toEqual({ dateFrom: '2026-01-01', dateTo: '2026-01-31' })
    expect(bankPeriodForPreset('previousMonth', TODAY)).toEqual({ dateFrom: '2025-12-01', dateTo: '2025-12-31' })
    expect(bankPeriodForPreset('quarter', new Date(2026, 4, 2))).toEqual({
      dateFrom: '2026-04-01',
      dateTo: '2026-06-30',
    })
    expect(bankPeriodForPreset('all', TODAY)).toEqual({ dateFrom: '', dateTo: '' })
  })

  it('detects the active preset and returns null for a custom range', () => {
    expect(activeBankPreset({ dateFrom: '', dateTo: '' }, TODAY)).toBe('all')
    expect(activeBankPreset({ dateFrom: '2025-12-01', dateTo: '2025-12-31' }, TODAY)).toBe('previousMonth')
    expect(activeBankPreset({ dateFrom: '2026-01-05', dateTo: '2026-01-20' }, TODAY)).toBeNull()
  })
})
