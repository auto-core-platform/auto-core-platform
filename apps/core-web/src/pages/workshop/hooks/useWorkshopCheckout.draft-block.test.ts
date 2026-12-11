import { describe, it, expect } from 'vitest'
import { getDraftBlockReason } from './useWorkshopCheckout.logic'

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
