import { describe, expect, it } from 'vitest'
import type { AgentProposal } from '@/api/agent-proposals'
import { isManuallyCompleted, resolveManualTarget } from './proposal-manual'

const proposal = (overrides: Record<string, unknown> = {}) =>
  ({
    tier: 'HUMAN_ONLY',
    status: 'PENDING',
    payload_json: {},
    subject_context: null,
    workshop_order_summary: null,
    ...overrides,
  }) as unknown as AgentProposal

const ref = (id: string) => ({ id, label: id })

describe('resolveManualTarget', () => {
  it('prefers the invoice over the order it bills', () => {
    const target = resolveManualTarget(
      proposal({ subject_context: { invoice: ref('in-1') }, workshop_order_summary: { id: 'wo-1' } }),
    )
    expect(target).toEqual({ kind: 'invoice', path: '/sales/invoices/in-1' })
  })

  it('falls back to the order, then the sales order, vehicle and customer', () => {
    expect(resolveManualTarget(proposal({ workshop_order_summary: { id: 'wo-1' } }))?.path).toBe('/workshop/orders/wo-1')
    expect(resolveManualTarget(proposal({ payload_json: { sales_order_id: 'so-1' } }))?.path).toBe('/sales-orders/so-1')
    expect(resolveManualTarget(proposal({ subject_context: { vehicle: ref('ve-1') } }))?.kind).toBe('vehicle')
    expect(resolveManualTarget(proposal({ subject_context: { customer: ref('cu-1') } }))).toEqual({
      kind: 'customer',
      path: '/customers/cu-1',
    })
  })

  it('offers no link when the proposal names no record', () => {
    expect(resolveManualTarget(proposal({ payload_json: null }))).toBeNull()
  })
})

describe('isManuallyCompleted', () => {
  it('is true only for an executed manual-only proposal', () => {
    expect(isManuallyCompleted(proposal({ status: 'EXECUTED' }))).toBe(true)
    expect(isManuallyCompleted(proposal({ status: 'EXECUTED', tier: 'PROPOSE' }))).toBe(false)
    expect(isManuallyCompleted(proposal())).toBe(false)
  })
})
