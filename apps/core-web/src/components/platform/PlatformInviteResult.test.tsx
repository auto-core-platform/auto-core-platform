import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PlatformTenantInvite } from '@/api/platform-tenants'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'

import dePlatform from '../../../../../locales/de/platform.json'
import enPlatform from '../../../../../locales/en/platform.json'
import { PlatformInviteResult } from './PlatformInviteResult'
import { PlatformResendInviteButton } from './PlatformResendInviteButton'

const resendMutateAsync = vi.fn()

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('@/api/platform-tenants', () => ({
  useResendPlatformTenantInvite: () => ({ mutateAsync: resendMutateAsync, isPending: false }),
}))

const LINK = 'https://auth.example/set-password'
const T = dePlatform.tenants
const withEmail = (text: string) => text.replace('{{email}}', 'chef@example.com')

function invite(overrides: Partial<PlatformTenantInvite> = {}) {
  return {
    email: 'chef@example.com',
    invitationStatus: 'INVITED',
    emailSent: false,
    inviteLink: LINK,
    ...overrides,
  } as PlatformTenantInvite
}

beforeAll(async () => {
  await ensureNamespaceLoaded('platform')
})

beforeEach(() => {
  vi.clearAllMocks()
})

describe('PlatformInviteResult', () => {
  it('reports a sent mail without showing the link', () => {
    render(<PlatformInviteResult invite={invite({ emailSent: true })} />)

    expect(screen.getByText(withEmail(T.inviteResult.sent))).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('warns and copies the link when no mail went out', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    render(<PlatformInviteResult invite={invite()} />)

    expect(screen.getByText(withEmail(T.inviteResult.notSent))).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: T.inviteResult.copyLink }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(T.inviteResult.copied))
    expect(writeText).toHaveBeenCalledWith(LINK)
  })

  it('says so when the clipboard refuses', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } })
    render(<PlatformInviteResult invite={invite()} />)

    fireEvent.click(screen.getByRole('button', { name: T.inviteResult.copyLink }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(T.inviteResult.copyFailed))
  })

  it('says that there is no link to hand over', () => {
    render(<PlatformInviteResult invite={invite({ inviteLink: null })} />)

    expect(screen.getByText(T.inviteResult.noLink)).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it.each([
    [true, T.inviteResult.noticeSent],
    [false, T.inviteResult.noticeNotSent],
  ])('tells support about an existing account (notice sent: %s)', (emailSent, notice) => {
    render(<PlatformInviteResult invite={invite({ invitationStatus: 'ACCEPTED', inviteLink: null, emailSent })} />)

    expect(screen.getByText(withEmail(T.inviteResult.existing))).toBeInTheDocument()
    expect(screen.getByText(notice)).toBeInTheDocument()
  })

  describe('in English', () => {
    beforeAll(async () => {
      await i18n.changeLanguage('en')
      await ensureNamespaceLoaded('platform')
    })
    afterAll(async () => {
      await i18n.changeLanguage('de')
    })

    it('renders the warning and the copy button in English', async () => {
      render(<PlatformInviteResult invite={invite()} />)

      expect(await screen.findByText(withEmail(enPlatform.tenants.inviteResult.notSent))).toBeInTheDocument()
      expect(screen.getByRole('button', { name: enPlatform.tenants.inviteResult.copyLink })).toBeInTheDocument()
    })
  })
})

describe('PlatformResendInviteButton', () => {
  it('resends for this member and hands the outcome up', async () => {
    resendMutateAsync.mockResolvedValue(invite())
    const onResult = vi.fn()
    render(<PlatformResendInviteButton tenantId='tenant-1' memberId='m1' onResult={onResult} />)

    fireEvent.click(screen.getByRole('button', { name: T.members.resend }))

    await waitFor(() => expect(onResult).toHaveBeenLastCalledWith(invite()))
    expect(resendMutateAsync).toHaveBeenCalledWith({ id: 'tenant-1', memberId: 'm1' })
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.warning).toHaveBeenCalledWith(withEmail(T.inviteResult.notSent))
  })

  it('shows one error and no outcome when the resend fails', async () => {
    resendMutateAsync.mockRejectedValue(new Error(''))
    const onResult = vi.fn()
    render(<PlatformResendInviteButton tenantId='tenant-1' memberId='m1' onResult={onResult} />)

    fireEvent.click(screen.getByRole('button', { name: T.members.resend }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(onResult).toHaveBeenCalledTimes(1)
    expect(onResult).toHaveBeenCalledWith(null)
  })
})
