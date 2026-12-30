import { describe, expect, it } from 'vitest'
import type { VehicleSale } from '@/api/vehicle-stock'
import { saleDeposit } from './sale-deposit'

const sale = (overrides: Partial<VehicleSale>) =>
  ({ status: 'DRAFT', customer_id: 'susi', sale_price: '15000.00', ...overrides }) as VehicleSale
const reserved = { reserved_for_customer_id: 'susi', reservation_deposit: '1000.00' }
const unreserved = { reserved_for_customer_id: null, reservation_deposit: null }
const input = { sale: undefined, vehicle: reserved, buyerId: 'susi', price: 15000, tradeInAllowance: null }

describe('saleDeposit (AUT-3575)', () => {
  it('takes the deposit of the reserving buyer and subtracts it from the price', () => {
    expect(saleDeposit(input)).toEqual({ amount: 1000, rest: 14000 })
  })

  it('subtracts a trade-in before the deposit', () => {
    expect(saleDeposit({ ...input, tradeInAllowance: 4000.5 })).toEqual({ amount: 1000, rest: 9999.5 })
  })

  it('has no rest without a price', () => {
    expect(saleDeposit({ ...input, price: Number.NaN })).toEqual({ amount: 1000, rest: null })
  })

  it('is empty without a deposit or for another buyer', () => {
    expect(saleDeposit({ ...input, vehicle: unreserved })).toBeNull()
    expect(saleDeposit({ ...input, buyerId: 'max' })).toBeNull()
  })

  it('reads the deposit from the sale when the vehicle carries no reservation', () => {
    const draft = sale({ reservation_deposit: '1000.00' })
    expect(saleDeposit({ ...input, sale: draft, vehicle: unreserved })).toEqual({ amount: 1000, rest: 14000 })
    expect(saleDeposit({ ...input, sale: draft, vehicle: unreserved, buyerId: 'max' })).toBeNull()
  })

  it('keeps the frozen deposit on an invoiced sale and uses its amount due', () => {
    const invoiced = sale({ status: 'INVOICED', reservation_deposit: '1000.00', amount_due_preview: '11000.00' })
    expect(saleDeposit({ ...input, sale: invoiced, vehicle: unreserved })).toEqual({ amount: 1000, rest: 10000 })
  })

  it.each(['DRAFT', 'INVOICED'])('names no rest on a %s sale while the trade-in loan amount is unknown (AUT-4791)', (status) => {
    const unknown = sale({ status, reservation_deposit: '1000.00', trade_in_loan: { bank_amount: null, customer_share: '0.00', customer_owes: '0.00' } })
    expect(saleDeposit({ ...input, sale: unknown, vehicle: unreserved })).toEqual({ amount: 1000, rest: null, restUnknown: true })
  })

  it.each(['CANCELLED', 'REVERSED'])('shows only the amount on a %s sale', (status) => {
    const closed = sale({ status, reservation_deposit: '1000.00' })
    expect(saleDeposit({ ...input, sale: closed, vehicle: unreserved })).toEqual({ amount: 1000, rest: null })
  })
})
