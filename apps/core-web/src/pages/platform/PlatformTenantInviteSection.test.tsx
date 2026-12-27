import { fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PlatformTenant } from '@/api/platform-tenants'

import dePlatform from '../../../../../locales/de/platform.json'
import { PlatformTenantInviteSection } from './PlatformTenantInviteSection'

const mutations = vi.hoisted(() => ({ invite: vi.fn(), resend: vi.fn(), reactivate: vi.fn() }))

vi.mock('@/api/platform-tenants', () => ({
  useInvitePlatformTenantAdmin: () => ({ mutateAsync: mutations.invite, isPending: false }),
  useResendPlatformTenantInvite: () => ({ mutateAsync: mutations.resend, isPending: false }),
  useReactivatePlatformTenantMember: () => ({ mutateAsync: mutations.reactivate, isPending: false }),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

const T = dePlatform.tenants
const onInviteResult = vi.fn()
const tenant = { id: 'tenant-1', isActive: true, memberCount: 1, hasOwner: true } as PlatformTenant

const conflict = (role: string, isActive: string) => ({
  status: 409,
  data: { code: 'TENANT_MEMBER_ALREADY_EXISTS', params: { memberId: 'member-1', role, isActive } },
})

async function inviteExisting(role: string, isActive: string) {
  mutations.invite.mockRejectedValueOnce(conflict(role, isActive))
  render(<PlatformTenantInviteSection tenant={tenant} onInviteResult={onInviteResult} />)
  fireEvent.change(screen.getByLabelText(T.invite.email), { target: { value: 'chef@gruber.example' } })
  fireEvent.click(screen.getByRole('button', { name: T.invite.submit }))
  return screen.findByTestId('platform-tenant-existing-member')
}

describe('PlatformTenantInviteSection with an existing member (AUT-3222)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('names the role and resends the invitation of an active member', async () => {
    const invite = { email: 'chef@gruber.example', emailSent: true, invitationStatus: 'INVITED' }
    mutations.resend.mockResolvedValue(invite)
    const notice = await inviteExisting('OWNER', 'true')

    expect(notice).toHaveTextContent('Diese Person ist bereits Inhaber.')
    expect(screen.queryByRole('button', { name: T.existingMember.reactivate })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: T.existingMember.resend }))

    const sent = T.inviteResult.sent.replace('{{email}}', invite.email)
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith(sent))
    expect(mutations.resend).toHaveBeenCalledWith({ id: 'tenant-1', memberId: 'member-1' })
    expect(onInviteResult).toHaveBeenLastCalledWith(invite)
    expect(mutations.reactivate).not.toHaveBeenCalled()
  })

  it('reports a resend that fails', async () => {
    mutations.resend.mockRejectedValue(new Error('boom'))
    await inviteExisting('ADMIN', 'true')
    fireEvent.click(screen.getByRole('button', { name: T.existingMember.resend }))

    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith(T.toast.resendFailed))
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('offers no resend for a deactivated member and clears the notice when the e-mail changes', async () => {
    const notice = await inviteExisting('ADMIN', 'false')

    expect(notice).toHaveTextContent('deaktiviert')
    expect(screen.queryByRole('button', { name: T.existingMember.resend })).toBeNull()
    expect(mutations.reactivate).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText(T.invite.email), { target: { value: 'neu@gruber.example' } })
    expect(screen.queryByTestId('platform-tenant-existing-member')).toBeNull()
  })
})

describe('PlatformTenantInviteSection without an owner (AUT-3230)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('invites as Inhaber without touching the role', async () => {
    mutations.invite.mockResolvedValueOnce({ email: 'chef@gruber.example', emailSent: true })
    render(<PlatformTenantInviteSection tenant={{ ...tenant, hasOwner: false }} onInviteResult={onInviteResult} />)
    fireEvent.change(screen.getByLabelText(T.invite.email), { target: { value: 'chef@gruber.example' } })
    fireEvent.click(screen.getByRole('button', { name: T.invite.submit }))

    await vi.waitFor(() =>
      expect(mutations.invite).toHaveBeenCalledWith({
        id: 'tenant-1',
        data: { email: 'chef@gruber.example', role: 'OWNER' },
      }),
    )
  })
})
