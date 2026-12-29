import { describe, expect, it } from 'vitest'
import { resolveLoanerRateState } from './loaner-booking-rate'

const base = (cents: number | null, reason = '') => ({ cents, reason })

describe('resolveLoanerRateState (AUT-3994)', () => {
  it('starts from the base and sends nothing while it is unchanged', () => {
    expect(resolveLoanerRateState(base(3900), null, null)).toMatchObject({ text: '39,00', problem: null, payload: {} })
    expect(resolveLoanerRateState(base(null), null, null)).toMatchObject({ text: '', problem: null, payload: {} })
    expect(resolveLoanerRateState(base(0), null, null)).toMatchObject({ free: true, problem: null, payload: {} })
  })

  it('sends a changed rate', () => {
    expect(resolveLoanerRateState(base(3900), '20', null).payload).toEqual({ dailyRateCents: 2000 })
  })

  it('asks for a reason before a loan becomes free', () => {
    expect(resolveLoanerRateState(base(3900), '0', null)).toMatchObject({ free: true, problem: 'noRateReason' })
    expect(resolveLoanerRateState(base(3900), '0', ' Kulanz ')).toMatchObject({
      problem: null,
      payload: { dailyRateCents: 0, dailyRateReason: 'Kulanz' },
    })
  })

  it('sends a changed reason of a free loan and refuses to clear it', () => {
    expect(resolveLoanerRateState(base(0, 'Alt'), null, 'Neu').payload).toEqual({ dailyRateReason: 'Neu' })
    expect(resolveLoanerRateState(base(0, 'Alt'), null, '').problem).toBe('noRateReason')
  })

  it('rejects an unreadable rate and an emptied one', () => {
    expect(resolveLoanerRateState(base(3900), 'abc', null).problem).toBe('badRate')
    expect(resolveLoanerRateState(base(3900), '', null).problem).toBe('badRate')
  })
})
