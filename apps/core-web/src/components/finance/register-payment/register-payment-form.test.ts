import { describe, expect, it } from 'vitest'
import { readLateEntry, readPaymentForm, type PaymentFormValues } from './register-payment-form'

const invoices = [
  { id: 'a', outstanding: '100.00', cashPaid: '0.00' },
  { id: 'b', outstanding: '50.00', cashPaid: '0.00' },
]

const values = (patch: Partial<PaymentFormValues>): PaymentFormValues => ({
  method: 'CASH',
  amounts: { a: '100,00', b: '50,00' },
  cashPart: '',
  cashGiven: '',
  amlConfirmed: false,
  ...patch,
})

describe('register payment form', () => {
  it('splits cash and card and computes the change', () => {
    const form = readPaymentForm(invoices, values({ method: 'BOTH', cashPart: '120', cashGiven: '200' }))

    expect(form.blocker).toBeNull()
    expect(form.change).toBe(8000)
    expect(form.request).toEqual({
      lines: [
        { invoiceId: 'a', amount: '100.00' },
        { invoiceId: 'b', amount: '50.00' },
      ],
      cashAmount: '120.00',
      cardAmount: '30.00',
      cashGiven: '200.00',
    })
  })

  it.each([
    ['invoice', { amounts: {} }],
    ['amount', { amounts: { a: '' } }],
    ['amountTooHigh', { amounts: { a: '100,01' } }],
    ['cashPart', { method: 'BOTH' as const, cashPart: '150' }],
    ['cashGiven', { cashGiven: '10' }],
  ])('blocks "%s"', (blocker, patch) => {
    expect(readPaymentForm(invoices, values(patch)).blocker).toBe(blocker)
  })

  it('asks for the money laundering confirmation when earlier cash reaches 10,000 for one invoice', () => {
    const car = [{ id: 'car', outstanding: '6000.00', cashPaid: '6000.00' }]

    expect(readPaymentForm(car, values({ amounts: { car: '4.000' } })).blocker).toBe('aml')
    expect(readPaymentForm(car, values({ amounts: { car: '3.999,99' } })).aml).toBe(false)
    expect(readPaymentForm(car, values({ method: 'CARD', amounts: { car: '6.000' } })).aml).toBe(false)
  })

  it('takes a late entry only with all fields and times in order', () => {
    const now = Date.parse('2026-03-10T18:00')
    const entry = {
      paperNumber: 'H-1',
      paperTime: '2026-03-10T10:00',
      outageStart: '2026-03-10T09:00',
      outageEnd: '2026-03-10T11:00',
      reason: 'Internet',
    }

    expect(readLateEntry(entry, now)).toMatchObject({ paperNumber: 'H-1', reason: 'Internet' })
    expect(readLateEntry({ ...entry, reason: ' ' }, now)).toBeNull()
    expect(readLateEntry({ ...entry, paperTime: '2026-03-10T12:00' }, now)).toBeNull()
    expect(readLateEntry(entry, Date.parse('2026-03-10T10:30'))).toBeNull()
  })
})
