import { describe, expect, it } from 'vitest'

import type { AgentProposal } from '@/api/agent-proposals'
import { groupLineProposals, isBatchApprovable } from './proposal-groups'

const make = (id: string, over: Partial<AgentProposal> = {}) =>
  ({
    id,
    action_type: 'workshop_order.add_line',
    tier: 'PROPOSE',
    status: 'PENDING',
    effective_summary: { target_type: 'WorkshopOrder', target_id: 'order-1', amount_eur: 10 },
    workshop_order_summary: { id: 'order-1', order_number: 'WO-1', customer_name: null, vehicle_registration: null, vehicle_description: null, site_name: 'Wien', in_active_site: true },
    ...over,
  }) as unknown as AgentProposal
const row = (proposal: AgentProposal) => ({ type: 'proposal' as const, proposal })
const triage = { type: 'triage' as const }

describe('groupLineProposals', () => {
  it('groups two line proposals of one order at the first position', () => {
    const rows = groupLineProposals([row(make('a')), triage, row(make('b'))])
    expect(rows.map((r) => r.type)).toEqual(['group', 'triage'])
    const group = rows[0] as { type: 'group'; group: { proposals: AgentProposal[]; summary: { order_number: string } } }
    expect(group.group.proposals.map((p) => p.id)).toEqual(['a', 'b'])
    expect(group.group.summary.order_number).toBe('WO-1')
  })

  it('keeps a single line, other orders and other actions as plain cards', () => {
    const other = make('c', { action_type: 'sales_order.apply_discount' })
    const rows = groupLineProposals([
      row(make('a')),
      row(make('b', { workshop_order_summary: null, effective_summary: { target_type: 'WorkshopOrder', target_id: 'order-2', amount_eur: 1 } } as never)),
      row(other),
    ])
    expect(rows.map((r) => r.type)).toEqual(['proposal', 'proposal', 'proposal'])
  })

  it('never offers HUMAN_ONLY or decided proposals for bulk approval', () => {
    expect(isBatchApprovable(make('a'))).toBe(true)
    expect(isBatchApprovable(make('a', { tier: 'HUMAN_ONLY' }))).toBe(false)
    expect(isBatchApprovable(make('a', { status: 'EXECUTED' }))).toBe(false)
  })

  it('AUT-2221: never offers a proposal of another site for bulk approval', () => {
    const foreign = make('a', {
      workshop_order_summary: { id: 'order-1', order_number: 'WO-1', customer_name: null, vehicle_registration: null, vehicle_description: null, site_name: 'Graz', in_active_site: false },
    } as never)
    expect(isBatchApprovable(foreign)).toBe(false)
  })
})
