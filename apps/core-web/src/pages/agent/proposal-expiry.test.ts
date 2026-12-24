import { describe, expect, it } from 'vitest'

import type { AgentProposal } from '@/api/agent-proposals'
import {
  expiresToday,
  expiringSoonFirst,
  isExpiringSoon,
  isResubmittable,
  resubmittedFromDate,
} from './proposal-expiry'

const HOUR = 60 * 60 * 1000
/** A fixed local noon, so "today" and "tomorrow" do not depend on the run time or time zone. */
const NOW = new Date(2030, 0, 15, 12, 0, 0)

const proposal = (hoursLeft: number, over: Partial<AgentProposal> = {}) =>
  ({
    id: String(hoursLeft),
    status: 'PENDING',
    tier: 'PROPOSE',
    preview_json: null,
    expires_at: new Date(NOW.getTime() + hoursLeft * HOUR).toISOString(),
    ...over,
  }) as AgentProposal

describe('proposal expiry (AUT-2799)', () => {
  it.each([
    [2, true],
    [23, true],
    [25, false],
    [-1, false],
  ])('an open proposal with %d hours left is expiring soon: %s', (hours, soon) => {
    expect(isExpiringSoon(proposal(hours), NOW.getTime())).toBe(soon)
  })

  it('never marks a decided proposal', () => {
    expect(isExpiringSoon(proposal(2, { status: 'REJECTED' }), NOW.getTime())).toBe(false)
  })

  it('tells today from tomorrow', () => {
    expect(expiresToday(proposal(2), NOW)).toBe(true)
    expect(expiresToday(proposal(20), NOW)).toBe(false)
  })

  it('puts expiring rows first, soonest first, and keeps the order of the others', () => {
    const rows = [72, 5, 48, 2].map((hours) => ({ type: 'proposal', proposal: proposal(hours) }))
    const sorted = expiringSoonFirst([{ type: 'triage' }, ...rows], NOW.getTime())
    expect(sorted.map((row) => ('proposal' in row ? row.proposal.id : row.type))).toEqual([
      '2',
      '5',
      'triage',
      '72',
      '48',
    ])
  })

  it('offers only expired, approvable proposals again', () => {
    expect(isResubmittable(proposal(-1, { status: 'EXPIRED' }))).toBe(true)
    expect(isResubmittable(proposal(-1, { status: 'EXPIRED', tier: 'HUMAN_ONLY' }))).toBe(false)
    expect(isResubmittable(proposal(2))).toBe(false)
  })

  it.each([
    { resubmitted_as: { id: 'new', status: 'PENDING', created_at: NOW.toISOString() } },
    { action_type: 'workshop.public_appointment' },
    { created_by_agent: 'api_key:k1' },
  ] as const)('does not offer %o again', (over) => {
    expect(isResubmittable(proposal(-1, { status: 'EXPIRED', ...over }))).toBe(false)
  })

  it('reads the reference to the replaced proposal', () => {
    const source = { id: 'old', created_at: NOW.toISOString() }
    expect(resubmittedFromDate(proposal(2, { preview_json: { resubmitted_from: source } }))).toBe(source.created_at)
    expect(resubmittedFromDate(proposal(2))).toBeNull()
  })
})
