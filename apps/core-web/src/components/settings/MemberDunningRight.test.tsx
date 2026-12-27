import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { TenantMember } from '@/api/tenant-members'
import { MemberDunningRight } from './MemberDunningRight'

const state = vi.hoisted(() => ({ enabled: true, save: vi.fn() }))

vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { dunningEnabled: state.enabled } }) }))
vi.mock('@/api/tenant-members', () => ({ useUpdateTenantMember: () => ({ mutateAsync: state.save, isPending: false }) }))

const member = { id: 'm1', role: 'ACCOUNTING', isActive: true, canApproveDunning: false } as TenantMember
const show = (value: TenantMember) => render(<MemberDunningRight member={value} locked={false} onSaved={() => {}} />)

describe('MemberDunningRight', () => {
  beforeEach(() => {
    state.enabled = true
    state.save.mockReset().mockResolvedValue(member)
  })

  it('lets the business grant the approval to an accounting member', async () => {
    show(member)
    fireEvent.click(screen.getByRole('checkbox'))
    await waitFor(() => expect(state.save).toHaveBeenCalledWith({ id: 'm1', data: { canApproveDunning: true } }))
  })

  it('is offered neither to other roles nor while dunning is off', () => {
    show({ ...member, role: 'SALES' })
    expect(screen.queryByRole('checkbox')).toBeNull()
    state.enabled = false
    show(member)
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
})
