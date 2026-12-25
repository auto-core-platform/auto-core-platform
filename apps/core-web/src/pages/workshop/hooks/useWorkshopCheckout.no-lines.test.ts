import { describe, expect, it } from 'vitest'
import { getDraftBlockReason } from './useWorkshopCheckout.logic'

const done = (lineItems: Array<{ partExecutionStatus?: string | null }>) => [
  { id: 'a', title: 'A', status: 'DONE', lineItems },
]
const reason = (tasks: ReturnType<typeof done>, orderStatus = 'COMPLETED', activeInvoiceId: string | null = null) =>
  getDraftBlockReason({ orderStatus, activeInvoiceId, tasks })

describe('getDraftBlockReason without lines (AUT-4066)', () => {
  it('WHEN a completed order has no line THEN the draft is blocked', () => {
    expect(reason([])).toEqual({ kind: 'noLines' })
    expect(reason(done([]))).toEqual({ kind: 'noLines' })
    expect(reason(done([{ partExecutionStatus: 'CANCELLED' }]))).toEqual({ kind: 'noLines' })
  })

  it('WHEN there is a line, a draft or an invoiced order THEN nothing is blocked', () => {
    expect(reason(done([{}]))).toBeNull()
    expect(reason(done([]), 'COMPLETED', 'inv-1')).toBeNull()
    expect(reason(done([]), 'INVOICED')).toBeNull()
  })
})
