import { describe, expect, it } from 'vitest'
import { hasOpenLoanerAtClosing } from './OrderOpenLoanerNotice'

const loaner = (status: string) => ({ status }) as never

describe('hasOpenLoanerAtClosing', () => {
  it('is true for a reserved or handed-over loaner on a completed or invoiced order', () => {
    expect(hasOpenLoanerAtClosing({ status: 'INVOICED', loanerBooking: loaner('HANDED_OVER') })).toBe(true)
    expect(hasOpenLoanerAtClosing({ status: 'COMPLETED', loanerBooking: loaner('RESERVED') })).toBe(true)
  })
  it('is false without a loaner, a returned loaner or an order still in work', () => {
    expect(hasOpenLoanerAtClosing({ status: 'INVOICED', loanerBooking: null })).toBe(false)
    expect(hasOpenLoanerAtClosing({ status: 'INVOICED', loanerBooking: loaner('RETURNED') })).toBe(false)
    expect(hasOpenLoanerAtClosing({ status: 'IN_PROGRESS', loanerBooking: loaner('HANDED_OVER') })).toBe(false)
  })
})
