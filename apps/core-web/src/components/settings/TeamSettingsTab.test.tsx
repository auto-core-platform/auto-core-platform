import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTenantMembers } from '@/api/tenant-members'
import { toast } from 'sonner'
import deSettings from '../../../../../locales/de/settings.json'
import { TeamSettingsTab } from './TeamSettingsTab'

const updateMutateAsync = vi.fn()
const inviteMutateAsync = vi.fn()
const resendMutateAsync = vi.fn()

const tenantMembersResult = {
  data: {
    data: [
      {
        id: 'member-1',
        email: 'owner@autocore.test',
        firstName: 'Sam',
        lastName: 'Owner',
        role: 'TECH',
        isActive: true,
      },
    ],
    meta: { total: 0, page: 1, limit: 100, totalPages: 1 },
  },
  error: null,
  isLoading: false,
  refetch: vi.fn(),
}

vi.mock('@/api/tenant-members', () => ({
  useTenantMembers: vi.fn(() => tenantMembersResult),
  useResendTenantMemberInvite: () => ({ mutateAsync: resendMutateAsync, isPending: false }),
  useInviteTenantMember: () => ({ mutateAsync: inviteMutateAsync, isPending: false }),
  useUpdateTenantMember: () => ({ mutateAsync: updateMutateAsync, isPending: false }),
}))

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock('@/components/data-table/DataTable', () => ({
  DataTable: ({
    data,
    rowBehaviour,
  }: {
    data: Array<{ id: string; email: string; invitationStatus?: string | null }>
    rowBehaviour?: { onRowClick?: (row: { id: string; email: string }) => void }
  }) => (
    <div>
      {data.map((member) => (
        <button key={member.id} type='button' onClick={() => rowBehaviour?.onRowClick?.(member)}>
          {member.email}
        </button>
      ))}
    </div>
  ),
}))

describe('TeamSettingsTab', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    updateMutateAsync.mockReset()
    inviteMutateAsync.mockReset()
    resendMutateAsync.mockReset()
  })

  it('keeps the invite action and renders no heading of its own (AUT-1165)', () => {
    render(
      <MemoryRouter>
        <TeamSettingsTab />
      </MemoryRouter>,
    )

    expect(screen.queryByRole('heading', { name: deSettings.tabs.team })).not.toBeInTheDocument()
    expect(screen.queryByText('Mandantenbenutzer einladen und ihre Mitgliedsrollen verwalten.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'owner@autocore.test' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deSettings.team.inviteButton })).toBeInTheDocument()
    expect(vi.mocked(useTenantMembers)).toHaveBeenCalledWith({
      includeInactive: true,
      limit: 100,
    })
  })

  it('surfaces a toast error when member role updates fail', async () => {
    updateMutateAsync.mockRejectedValueOnce(new Error('Role update failed'))

    render(
      <MemoryRouter>
        <TeamSettingsTab />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'owner@autocore.test' }))

    await screen.findByText(deSettings.team.sheet.title)
    const trigger = await screen.findByLabelText(deSettings.team.sheet.roleAria)
    expect(trigger).toHaveTextContent('Mechaniker')
    expect(trigger).not.toHaveTextContent('TECH')
    // Radix Select opens on pointer down and needs the pointer capture API, which jsdom lacks.
    Object.assign(Element.prototype, {
      hasPointerCapture: () => false,
      setPointerCapture: () => undefined,
      releasePointerCapture: () => undefined,
    })
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' })
    fireEvent.click(await screen.findByRole('option', { name: 'Administrator' }))

    await waitFor(() => {
      expect(updateMutateAsync).toHaveBeenCalledWith({
        id: 'member-1',
        data: { role: 'ADMIN' },
      })
    })

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(deSettings.team.toast.roleFailed)
    })
  })

  it('names the address and offers to copy the link after inviting', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    inviteMutateAsync.mockResolvedValueOnce({
      id: 'member-2',
      email: 'neu@autocore.test',
      emailSent: true,
      inviteLink: 'https://auth.example/reset?oobCode=abc',
      invitationStatus: 'INVITED',
    })

    render(
      <MemoryRouter>
        <TeamSettingsTab />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: deSettings.team.inviteButton }))
    fireEvent.change(await screen.findByLabelText(deSettings.team.inviteDialog.email), {
      target: { value: 'Neu@Autocore.test' },
    })
    fireEvent.click(screen.getByRole('button', { name: deSettings.team.inviteDialog.submit }))

    expect(await screen.findByText('Einladung an neu@autocore.test gesendet.')).toBeInTheDocument()
    expect(inviteMutateAsync).toHaveBeenCalledWith({ email: 'neu@autocore.test', role: 'TECH' })

    fireEvent.click(screen.getByRole('button', { name: deSettings.team.inviteSuccess.copyLink }))
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('https://auth.example/reset?oobCode=abc')
    })
    expect(toast.success).toHaveBeenCalledWith(deSettings.team.inviteSuccess.copied)
  })

  it('tells the admin when no email went out and keeps the link available', async () => {
    inviteMutateAsync.mockResolvedValueOnce({
      id: 'member-2',
      email: 'neu@autocore.test',
      emailSent: false,
      inviteLink: 'https://auth.example/reset?oobCode=abc',
      invitationStatus: 'INVITED',
    })

    render(
      <MemoryRouter>
        <TeamSettingsTab />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: deSettings.team.inviteButton }))
    fireEvent.change(await screen.findByLabelText(deSettings.team.inviteDialog.email), {
      target: { value: 'neu@autocore.test' },
    })
    fireEvent.click(screen.getByRole('button', { name: deSettings.team.inviteDialog.submit }))

    expect(await screen.findByText(/Keine E-Mail an neu@autocore.test versendet/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deSettings.team.inviteSuccess.copyLink })).toBeInTheDocument()
  })

  it('shows an error toast and keeps the form when inviting fails', async () => {
    inviteMutateAsync.mockRejectedValueOnce(new Error('boom'))

    render(
      <MemoryRouter>
        <TeamSettingsTab />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: deSettings.team.inviteButton }))
    fireEvent.change(await screen.findByLabelText(deSettings.team.inviteDialog.email), {
      target: { value: 'neu@autocore.test' },
    })
    fireEvent.click(screen.getByRole('button', { name: deSettings.team.inviteDialog.submit }))

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalled()
    })
    expect(screen.getByLabelText(deSettings.team.inviteDialog.email)).toBeInTheDocument()
  })

  it('offers "resend invitation" only for a member who has not signed in', async () => {
    vi.mocked(useTenantMembers).mockReturnValueOnce({
      ...tenantMembersResult,
      data: {
        ...tenantMembersResult.data,
        data: [{ ...tenantMembersResult.data.data[0], invitationStatus: 'INVITED' }],
      },
    } as unknown as ReturnType<typeof useTenantMembers>)
    resendMutateAsync.mockResolvedValueOnce({
      id: 'member-1',
      email: 'owner@autocore.test',
      emailSent: true,
      inviteLink: 'https://auth.example/reset?oobCode=xyz',
    })

    render(
      <MemoryRouter>
        <TeamSettingsTab />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'owner@autocore.test' }))
    expect(await screen.findByText(deSettings.team.status.invited)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deSettings.team.sheet.resendInvite }))

    await waitFor(() => {
      expect(resendMutateAsync).toHaveBeenCalledWith('member-1')
    })
    expect(toast.success).toHaveBeenCalledWith(deSettings.team.toast.resent)
  })

  it('hides "resend invitation" for a member who already signed in', async () => {
    render(
      <MemoryRouter>
        <TeamSettingsTab />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'owner@autocore.test' }))
    await screen.findByText(deSettings.team.sheet.title)
    expect(screen.queryByRole('button', { name: deSettings.team.sheet.resendInvite })).not.toBeInTheDocument()
  })
})
