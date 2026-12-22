import { describe, expect, it } from 'vitest'
import { invoiceNumberTakenNotice } from './invoice-number-taken'

const error = (data: Record<string, unknown>) => ({ response: { status: 409, data } })

describe('invoiceNumberTakenNotice (AUT-3468)', () => {
  it('links to the number series of the legal entity', () => {
    const notice = invoiceNumberTakenNotice(
      error({ code: 'INVOICE_NUMBER_ALREADY_USED', takenNumber: 'RE-2026-0001', nextFreeNumber: '79', legalEntityId: 'le 1' }),
    )
    expect(notice?.settingsPath).toBe('/settings/finance?legalEntityId=le%201')
  })

  it('links to the finance settings without a legal entity', () => {
    const notice = invoiceNumberTakenNotice(error({ code: 'INVOICE_NUMBER_ALREADY_USED' }))
    expect(notice?.settingsPath).toBe('/settings/finance')
  })

  it('is null for other errors', () => {
    expect(invoiceNumberTakenNotice(error({ code: 'PRISMA_P2002' }))).toBeNull()
    expect(invoiceNumberTakenNotice(new Error('offline'))).toBeNull()
  })
})
