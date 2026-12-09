import { describe, expect, it } from 'vitest'
import { parsePaymentTerms } from './vendor-payment-terms'

const draft = (netDays: string, skontoDays: string, skontoPercent: string) => ({ netDays, skontoDays, skontoPercent })

describe('parsePaymentTerms (AUT-1537)', () => {
  it('parses 30 net, 14 days 2 percent (also with decimal comma)', () => {
    expect(parsePaymentTerms(draft('30', '14', '2,5'))).toEqual({
      paymentTermDays: 30,
      skontoDays: 14,
      skontoPercent: 2.5,
    })
  })

  it('treats empty fields as cleared (null)', () => {
    expect(parsePaymentTerms(draft('', '', ''))).toEqual({ paymentTermDays: null, skontoDays: null, skontoPercent: null })
  })

  it.each([
    ['Skonto days without percent', draft('30', '14', '')],
    ['Skonto percent without days', draft('30', '', '2')],
    ['Skonto days not shorter than net days', draft('14', '14', '2')],
    ['text', draft('abc', '', '')],
    ['negative days', draft('-1', '', '')],
    ['fractional days', draft('30.5', '', '')],
    ['percent above 100', draft('30', '14', '101')],
  ])('rejects %s', (_label, value) => {
    expect(parsePaymentTerms(value)).toBeNull()
  })
})
