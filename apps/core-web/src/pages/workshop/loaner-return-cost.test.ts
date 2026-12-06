import { describe, expect, it } from 'vitest'
import type { LoanerReturnCostPreview } from '@/api/loaner-vehicles'
import {
  buildReturnCostPayload,
  checkLoanerReturnCost,
  initialReturnCostForm,
  parseEuroToCents,
} from './loaner-return-cost'

const preview: LoanerReturnCostPreview = {
  dailyRateCents: 3900,
  plannedDays: 2,
  actualDays: 3,
  lateDays: 1,
  suggestedCents: 11700,
  fuelOut: 80,
  workshopOrderId: 'order-1',
  orderInvoiced: false,
  splitInvoicingEnabled: true,
}

describe('loaner return cost', () => {
  it('parses euro input with comma or dot', () => {
    expect(parseEuroToCents('39,50')).toBe(3950)
    expect(parseEuroToCents('39.5')).toBe(3950)
    expect(parseEuroToCents('')).toBeNull()
    expect(parseEuroToCents('-1')).toBeNull()
    expect(parseEuroToCents('abc')).toBeNull()
  })

  it('takes the proposal without a reason', () => {
    const form = initialReturnCostForm(preview)
    expect(form.amount).toBe('117.00')
    expect(checkLoanerReturnCost(form, preview)).toBe('ok')
    expect(buildReturnCostPayload(form, preview)).toEqual({
      costBearer: 'CUSTOMER',
      feeCents: undefined,
      feeReason: undefined,
    })
  })

  it('sends the amount when it differs from the proposal', () => {
    const form = { ...initialReturnCostForm(preview), amount: '100', reason: 'Tank' }
    expect(buildReturnCostPayload(form, preview).feeCents).toBe(10000)
  })

  it('needs a reason for 0, a changed amount or a non-customer bearer', () => {
    const base = initialReturnCostForm(preview)
    expect(checkLoanerReturnCost({ ...base, amount: '0' }, preview)).toBe('reasonRequired')
    expect(checkLoanerReturnCost({ ...base, amount: '100' }, preview)).toBe('reasonRequired')
    expect(checkLoanerReturnCost({ ...base, bearer: 'WARRANTY' }, preview)).toBe('reasonRequired')
    expect(checkLoanerReturnCost({ ...base, amount: '0', reason: 'Kulanz' }, preview)).toBe('ok')
    expect(checkLoanerReturnCost({ ...base, amount: 'x' }, preview)).toBe('amountInvalid')
  })
})
