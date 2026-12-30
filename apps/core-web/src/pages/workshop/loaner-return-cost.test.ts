import { describe, expect, it } from 'vitest'
import type { LoanerReturnCostPreview } from '@/api/loaner-vehicles'
import {
  buildReturnCostPayload,
  checkLoanerReturnCost,
  centsToEuroInput,
  initialReturnCostForm,
  canInvoiceSeparately,
} from './loaner-return-cost'

const preview: LoanerReturnCostPreview = {
  dailyRateCents: 3900,
  plannedDays: 2,
  actualDays: 3,
  lateDays: 1,
  suggestedCents: 11700,
  fuelOut: 80,
  workshopOrderId: 'order-1',
  customerId: 'customer-1',
  orderInvoiced: false,
  splitInvoicingEnabled: true,
  tankLiters: null,
  fuelPriceCentsPerLiter: null,
  fuelFlatFeeCents: null,
  nonTaxableAccountSet: false,
  nonTaxableKinds: [],
}

describe('loaner return cost', () => {
  it('prefills amounts with a decimal comma', () => {
    expect(centsToEuroInput(3900)).toBe('39,00')
    expect(centsToEuroInput(125000)).toBe('1250,00')
  })

  it('takes the proposal without a reason', () => {
    const form = initialReturnCostForm(preview)
    expect(form.amount).toBe('117,00')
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

describe('canInvoiceSeparately (AUT-3985)', () => {
  const form = { bearer: 'CUSTOMER' as const, amount: '78,00', reason: '' }

  it('offers an own invoice only for a customer-borne amount that goes on no order', () => {
    expect(canInvoiceSeparately(form, '')).toBe(true)
    expect(canInvoiceSeparately(form, 'order-1')).toBe(false)
    expect(canInvoiceSeparately({ ...form, bearer: 'GOODWILL' }, '')).toBe(false)
    expect(canInvoiceSeparately({ ...form, amount: '0' }, '')).toBe(false)
    expect(canInvoiceSeparately(null, '')).toBe(false)
  })
})
