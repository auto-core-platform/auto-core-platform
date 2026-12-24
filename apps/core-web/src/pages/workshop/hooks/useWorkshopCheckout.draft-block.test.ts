import { describe, it, expect } from 'vitest'
import { getCheckoutCapabilities, getDraftBlockReason, getIssueBlockReason } from './useWorkshopCheckout.logic'

const tasks = [
  { id: 'a', title: 'A', status: 'DONE' },
  { id: 'b', title: 'B', status: 'IN_PROGRESS' },
]

describe('getDraftBlockReason (AUT-2029)', () => {
  it('lists open tasks while the order is not completed', () => {
    expect(getDraftBlockReason({ orderStatus: 'IN_PROGRESS', activeInvoiceId: null, tasks })).toEqual({
      kind: 'openTasks',
      tasks: [{ id: 'b', title: 'B' }],
    })
  })

  it('falls back to the order reason when every task is done', () => {
    expect(getDraftBlockReason({ orderStatus: 'IN_PROGRESS', activeInvoiceId: null, tasks: [tasks[0]!] })).toEqual({
      kind: 'notCompleted',
    })
  })

  it.each(['COMPLETED', 'INVOICED', 'CANCELLED'])('has no reason for %s orders', (orderStatus) => {
    expect(getDraftBlockReason({ orderStatus, activeInvoiceId: null, tasks })).toBeNull()
  })

  it('has no reason once an invoice is linked', () => {
    expect(getDraftBlockReason({ orderStatus: 'IN_PROGRESS', activeInvoiceId: 'inv', tasks })).toBeNull()
  })
})

describe('getIssueBlockReason (AUT-4051)', () => {
  it('lists open tasks while a draft exists on a reopened order', () => {
    expect(getIssueBlockReason({ orderStatus: 'IN_PROGRESS', invoiceStatus: 'DRAFT', tasks })).toEqual({
      kind: 'openTasks',
      step: 'issue',
      tasks: [{ id: 'b', title: 'B' }],
    })
  })

  it('names the order status when every task is done', () => {
    expect(getIssueBlockReason({ orderStatus: 'IN_PROGRESS', invoiceStatus: 'DRAFT', tasks: [tasks[0]!] })).toEqual({
      kind: 'notCompleted',
      step: 'issue',
    })
  })

  it.each([
    ['COMPLETED', 'DRAFT'],
    ['INVOICED', 'DRAFT'],
    ['IN_PROGRESS', 'ISSUED'],
    ['IN_PROGRESS', null],
  ])('has no reason for a %s order with invoice status %s', (orderStatus, invoiceStatus) => {
    expect(getIssueBlockReason({ orderStatus, invoiceStatus, tasks })).toBeNull()
  })
})

describe('getCheckoutCapabilities: task deletion (AUT-4051)', () => {
  const base = { orderStatus: 'COMPLETED', isLocked: false, isCreateDraftPending: false, isIssuePending: false }

  it.each([
    [[{ status: 'DRAFT' }], false],
    [[{ status: 'DRAFT' }, { status: 'ISSUED' }], true],
  ])('with order invoices %j locks tasks: %s', (orderInvoices, locked) => {
    const capabilities = getCheckoutCapabilities({ ...base, activeInvoiceId: 'inv', invoiceStatus: 'DRAFT', orderInvoices })
    expect(capabilities.hasIssuedInvoice).toBe(locked)
  })

  it('keeps tasks locked after a full credit note, when no invoice is active', () => {
    const capabilities = getCheckoutCapabilities({ ...base, activeInvoiceId: null, invoiceStatus: null, orderInvoices: [{ status: 'ISSUED' }] })
    expect(capabilities.hasIssuedInvoice).toBe(true)
  })
})
