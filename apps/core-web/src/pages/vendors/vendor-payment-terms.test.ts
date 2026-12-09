import { describe, expect, it } from 'vitest'
import { parsePaymentTerms } from './vendor-payment-terms'

const draft = (netDays: string, skontoDays: string, skontoPercent: string) => ({ netDays, skontoDays, skontoPercent })

describe('parsePaymentTerms (AUT-1537)', () => {
  it('parses 30 net, 14 days 2.5 percent (decimal comma)', () => {
    expect(parsePaymentTerms(draft('30', '14', '2,5'))).toEqual({
      ok: true,
      value: { paymentTermDays: 30, skontoDays: 14, skontoPercent: 2.5 },
    })
  })

  it('treats empty fields as cleared (null)', () => {
    expect(parsePaymentTerms(draft('', '', ''))).toEqual({
      ok: true,
      value: { paymentTermDays: null, skontoDays: null, skontoPercent: null },
    })
  })

  it.each([
    ['text in net days', draft('abc', '', ''), 'netDays', 'number'],
    ['negative net days', draft('-1', '', ''), 'netDays', 'number'],
    ['fractional Skonto days', draft('30', '1.5', '2'), 'skontoDays', 'number'],
    ['percent above 100', draft('30', '14', '101'), 'skontoPercent', 'percent'],
    ['Skonto days without percent', draft('30', '14', ''), 'skontoPercent', 'skontoPair'],
    ['Skonto percent without days', draft('30', '', '2'), 'skontoDays', 'skontoPair'],
    ['Skonto days not below net days', draft('14', '14', '2'), 'skontoDays', 'skontoWindow'],
    ['Skonto days above the 30-day default', draft('', '45', '2'), 'skontoDays', 'skontoWindow'],
  ])('rejects %s on the right field', (_label, value, field, error) => {
    expect(parsePaymentTerms(value)).toEqual({ ok: false, field, error })
  })
})
