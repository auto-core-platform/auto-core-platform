import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import type { OpenLoanerFee } from '@/api/loaner-fees'
import { createLoanerFeeActions } from './loaner-fee-actions'

const t = ((key: string) => key) as unknown as TFunction<'workshop'>
const [invoice] = createLoanerFeeActions(t)

const record = (costBearer: OpenLoanerFee['costBearer'], customerBillable: boolean) => ({
  id: 'loaner-fees',
  fees: [{ booking: { id: 'b-1' } as OpenLoanerFee['booking'], costBearer, customerBillable }],
})

describe('loaner fee actions (AUT-3993)', () => {
  it.each([
    ['GOODWILL', true],
    ['WARRANTY', true],
    ['CUSTOMER', true],
    ['GOODWILL', false],
  ] as const)('days borne by %s: invoice offered = %s', (costBearer, billable) => {
    expect(invoice.isEnabled?.(record(costBearer, billable))).toBe(billable)
  })
})
