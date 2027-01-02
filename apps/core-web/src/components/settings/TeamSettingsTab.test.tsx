import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTenantMembers } from '@/api/tenant-members'
import { toast } from 'sonner'
import deSettings from '../../../../../locales/de/settings.json'
import { TeamSettingsTab } from './TeamSettingsTab'

const authState = vi.hoisted(() => ({
  email: 'admin@autocore.test',
  role: 'ADMIN',
}))

vi.mock('@/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { email: authState.email }, claims: { role: authState.role } }),
}))

const siteState = vi.hoisted(() => ({
  sites: [
    { id: 'site-wien', name: 'Wien' },
    { id: 'site-graz', name: 'Graz' },
  ] as Array<{ id: string; name: string }>,
  memberSiteIds: ['site-wien'] as string[],
  loadError: null as Error | null,
}))

vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: 'site-wien' } }) }))
vi.mock('@/api/site-admin', () => ({
  useAdminSites: () => ({
    data: siteState.sites.map((site) => ({ ...site, is_active: true })),
    error: siteState.loadError,
    isLoading: false,
  }),
}))

const updateMutateAsync = vi.fn()
const setSitesMutateAsync = vi.fn()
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

// Without the right to manage member roles the sheet keeps the single-role field (roles: MemberRolesSection.test).
vi.mock('./roles/use-role-admin', () => ({ useRoleAdmin: () => ({ canManageMemberRoles: false }) }))

vi.mock('@/api/tenant-members', () => ({
  useTenantMemberSites: () => ({ data: { siteIds: siteState.memberSiteIds }, error: null, isLoading: false }),
  useSetTenantMemberSites: () => ({ mutateAsync: setSitesMutateAsync, isPending: false }),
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
    setSitesMutateAsync.mockReset()
    siteState.sites = [
      { id: 'site-wien', name: 'Wien' },
      { id: 'site-graz', name: 'Graz' },
    ]
    siteState.memberSiteIds = ['site-wien']
    siteState.loadError = null
    authState.email = 'admin@autocore.test'
    authState.role = 'ADMIN'
    tenantMembersResult.data.data[0].role = 'TECH'
  })

  function openSheet() {
    render(
      <MemoryRouter>
        <TeamSettingsTab />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'owner@autocore.test' }))
  }

  it('locks role and deactivate on the own account and explains why (AUT-1644)', async () => {
    authState.email = 'Owner@autocore.test'
    openSheet()

    expect(await screen.findByLabelText(deSettings.team.sheet.roleAria)).toBeDisabled()
    expect(screen.getByRole('button', { name: deSettings.team.sheet.deactivate })).toBeDisabled()
    expect(screen.getByTestId('team-member-lock-hint')).toHaveTextContent(deSettings.team.sheet.lock.self)
  })

  it('locks an owner for an admin but not for an owner (AUT-1644)', async () => {
    tenantMembersResult.data.data[0].role = 'OWNER'
    openSheet()
    expect(await screen.findByLabelText(deSettings.team.sheet.roleAria)).toBeDisabled()
    expect(screen.getByTestId('team-member-lock-hint')).toHaveTextContent(deSettings.team.sheet.lock.ownerOnly)
    cleanup()

    authState.role = 'OWNER'
    openSheet()
    expect(await screen.findByLabelText(deSettings.team.sheet.roleAria)).toBeEnabled()
    expect(screen.queryByTestId('team-member-lock-hint')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deSettings.team.sheet.deactivate })).toBeEnabled()
  })

  it('does not offer Inhaber to an admin, but to an owner (AUT-1644)', async () => {
    Object.assign(Element.prototype, {
      hasPointerCapture: () => false,
      setPointerCapture: () => undefined,
      releasePointerCapture: () => undefined,
    })
    openSheet()
    fireEvent.pointerDown(await screen.findByLabelText(deSettings.team.sheet.roleAria), {
      button: 0,
      ctrlKey: false,
      pointerType: 'mouse',
    })
    expect(await screen.findByRole('option', { name: 'Administrator' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Inhaber' })).not.toBeInTheDocument()
    cleanup()

    authState.role = 'OWNER'
    openSheet()
    fireEvent.pointerDown(await screen.findByLabelText(deSettings.team.sheet.roleAria), {
      button: 0,
      ctrlKey: false,
      pointerType: 'mouse',
    })
    expect(await screen.findByRole('option', { name: 'Inhaber' })).toBeInTheDocument()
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
    expect(updateMutateAsync).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: deSettings.team.sheet.saveRole }))
    fireEvent.click(await screen.findByRole('button', { name: deSettings.team.sheet.roleChange.confirm }))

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

  function openSalesSheet() {
    const member = { ...tenantMembersResult.data.data[0], role: 'SALES', canCollectPayment: false }
    tenantMembersResult.data.data[0].role = 'SALES'
    updateMutateAsync.mockImplementation(({ data }) => {
      Object.assign(member, data)
      // As the server does: leaving SALES clears the right.
      if (member.role !== 'SALES') member.canCollectPayment = false
      return Promise.resolve({ ...member })
    })
    openSheet()
    return screen.getByRole('checkbox', { name: deSettings.team.sheet.payments.label })
  }

  async function changeRole(optionName: string) {
    // Radix Select opens on pointer down and needs the pointer capture API, which jsdom lacks.
    Object.assign(Element.prototype, {
      hasPointerCapture: () => false,
      setPointerCapture: () => undefined,
      releasePointerCapture: () => undefined,
    })
    fireEvent.pointerDown(screen.getByLabelText(deSettings.team.sheet.roleAria), {
      button: 0,
      ctrlKey: false,
      pointerType: 'mouse',
    })
    fireEvent.click(await screen.findByRole('option', { name: optionName }))
    fireEvent.click(screen.getByRole('button', { name: deSettings.team.sheet.saveRole }))
    const confirm = await screen.findByRole('button', { name: deSettings.team.sheet.roleChange.confirm })
    const saves = updateMutateAsync.mock.calls.length
    fireEvent.click(confirm)
    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalledTimes(saves + 1))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  }

  it('keeps the box ticked when a grant succeeds and the revoke then fails (AUT-3326)', async () => {
    const checkbox = openSalesSheet()
    fireEvent.click(checkbox)
    await waitFor(() => expect(checkbox).toBeChecked())

    updateMutateAsync.mockRejectedValueOnce(new Error('revoke failed'))
    fireEvent.click(checkbox)

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(updateMutateAsync).toHaveBeenLastCalledWith({ id: 'member-1', data: { canCollectPayment: false } })
    expect(checkbox).toBeChecked()
  })

  it('shows an empty box after a grant and the role change SALES, TECH, SALES (AUT-3326)', async () => {
    fireEvent.click(openSalesSheet())
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: deSettings.team.sheet.payments.label })).toBeChecked(),
    )

    await changeRole('Mechaniker')
    await waitFor(() =>
      expect(screen.queryByRole('checkbox', { name: deSettings.team.sheet.payments.label })).not.toBeInTheDocument(),
    )
    await changeRole('Verkauf')

    expect(await screen.findByRole('checkbox', { name: deSettings.team.sheet.payments.label })).not.toBeChecked()
  })

  async function submitInvite() {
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
  }

  const invited = { id: 'member-2', email: 'neu@autocore.test', invitationStatus: 'INVITED' }
  const LINK = 'https://auth.example/reset?oobCode=abc'

  it('shows one sentence per role in the invite dialog (AUT-2613)', async () => {
    render(
      <MemoryRouter>
        <TeamSettingsTab />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: deSettings.team.inviteButton }))
    const hints = await screen.findByTestId('team-invite-role-hints')
    expect(hints.querySelectorAll('li')).toHaveLength(4)
    expect(hints).toHaveTextContent(deSettings.team.roleHints.TECH)
    expect(hints).not.toHaveTextContent(deSettings.team.roleHints.OWNER)
  })

  it('copies the link and confirms with a toast', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    inviteMutateAsync.mockResolvedValueOnce({ ...invited, emailSent: true, inviteLink: LINK })

    await submitInvite()
    fireEvent.click(await screen.findByRole('button', { name: deSettings.team.inviteSuccess.copyLink }))

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(LINK))
    expect(toast.success).toHaveBeenCalledWith(deSettings.team.inviteSuccess.copied)
  })

  it('reports a failed copy with a toast', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } })
    inviteMutateAsync.mockResolvedValueOnce({ ...invited, emailSent: true, inviteLink: LINK })

    await submitInvite()
    fireEvent.click(await screen.findByRole('button', { name: deSettings.team.inviteSuccess.copyLink }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deSettings.team.inviteSuccess.copyFailed))
  })

  it('shows the invite failure message and keeps the form', async () => {
    inviteMutateAsync.mockRejectedValueOnce(new Error('boom'))

    await submitInvite()

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deSettings.team.toast.inviteFailed))
    expect(screen.getByLabelText(deSettings.team.inviteDialog.email)).toBeInTheDocument()
  })

  it('shows the German pending hint with "Erneut senden" and resends the open invitation (AUT-2604)', async () => {
    inviteMutateAsync.mockRejectedValueOnce({
      response: {
        status: 409,
        data: { statusCode: 409, code: 'INVITATION_PENDING', message: 'x', params: { memberId: 'member-2' } },
      },
    })
    resendMutateAsync.mockResolvedValueOnce({ ...invited, emailSent: true })

    await submitInvite()

    const hint = await screen.findByTestId('team-invite-pending')
    expect(hint).toHaveTextContent('Einladung läuft noch')
    expect(toast.error).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: deSettings.team.inviteDialog.resend }))

    await waitFor(() => expect(resendMutateAsync).toHaveBeenCalledWith('member-2'))
    expect(await screen.findByTestId('team-invite-success')).toBeInTheDocument()
    expect(screen.queryByTestId('team-invite-pending')).not.toBeInTheDocument()
  })

  it('keeps the plain error toast for other invite failures, without the resend hint (AUT-2604)', async () => {
    inviteMutateAsync.mockRejectedValueOnce({
      response: { status: 422, data: { statusCode: 422, message: 'unverified' } },
    })

    await submitInvite()

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Die Anfrage konnte nicht verarbeitet werden.'))
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('team-invite-pending')).not.toBeInTheDocument()
  })

  it('shows an empty state in the invite dialog when the tenant has no sites (AUT-1647)', async () => {
    siteState.sites = []
    render(
      <MemoryRouter>
        <TeamSettingsTab />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: deSettings.team.inviteButton }))
    expect(await screen.findByText(deSettings.team.sites.empty)).toBeInTheDocument()
  })

  it('shows the load error for the sites in the details sheet (AUT-1647)', async () => {
    siteState.loadError = new Error('down')
    openSheet()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })
})
