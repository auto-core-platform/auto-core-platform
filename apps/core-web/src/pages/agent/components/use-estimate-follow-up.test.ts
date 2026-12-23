import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import type { AgentProposal } from '@/api/agent-proposals'
import { useEstimateFollowUp } from './use-estimate-follow-up'

const navigate = vi.fn()
const access = vi.hoisted(() => ({ allowed: true }))

vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('sonner', () => ({ toast: { info: vi.fn() } }))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => ({}) }))
vi.mock('@/features/actions/action-role-predicates', () => ({ canOpenEstimate: () => access.allowed }))

const proposal = (id: string, overThreshold: boolean | null): AgentProposal =>
  ({
    id,
    status: 'PENDING',
    action_type: 'workshop_order.add_line',
    workshop_order_summary: {
      id: 'wo-1',
      order_number: 'WO-2026-0064',
      estimate_impact:
        overThreshold === null
          ? null
          : { status: 'APPROVED', estimate_gross: '100.00', new_gross: '200.00', over_threshold: overThreshold },
    },
  }) as unknown as AgentProposal

const hook = () => renderHook(() => useEstimateFollowUp()).result.current

describe('useEstimateFollowUp (AUT-2802)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    access.allowed = true
  })

  it('WHEN the last open line exceeds the estimate THEN it leads to the customer notice', () => {
    const one = proposal('p-1', true)
    const options = hook().forProposal(one, [one])

    expect(options?.action.label).toBe('approvals.impact.notify')
    options?.action.onClick()
    expect(navigate).toHaveBeenCalledWith('/workshop/orders/wo-1?action=workOrder.notifyEstimateOverrun')
  })

  it('WHEN other lines of the order stay open THEN it offers a new version, not a notice', () => {
    const one = proposal('p-1', true)
    const options = hook().forProposal(one, [one, proposal('p-2', true)])

    expect(options?.action.label).toBe('approvals.impact.newVersion')
  })

  it('WHEN there is no estimate or no estimate access THEN there is no follow-up', () => {
    const none = proposal('p-1', null)
    expect(hook().forProposal(none, [none])).toBeUndefined()

    access.allowed = false
    const one = proposal('p-1', true)
    expect(hook().forProposal(one, [one])).toBeUndefined()
  })

  it('WHEN a bulk approval applies two lines of one order THEN one follow-up is announced', () => {
    const proposals = [proposal('p-1', false), proposal('p-2', false)]

    hook().announceBatch(['p-1', 'p-2'], proposals)

    expect(toast.info).toHaveBeenCalledTimes(1)
  })

  it('WHEN a bulk approval applied nothing THEN nothing is announced', () => {
    hook().announceBatch([], [proposal('p-1', true)])

    expect(toast.info).not.toHaveBeenCalled()
  })
})
