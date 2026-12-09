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
vi.mock('@/api/sites', () => ({
  useSiteDirectory: () => ({ data: siteState.sites, error: siteState.loadError, isLoading: false }),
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
  it('invites with the active site preselected and both chosen sites in one request (AUT-1647)', async () => {
    inviteMutateAsync.mockResolvedValueOnce({ ...invited, emailSent: true, inviteLink: null })
    render(
      <MemoryRouter>
        <TeamSettingsTab />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: deSettings.team.inviteButton }))
    fireEvent.change(await screen.findByLabelText(deSettings.team.inviteDialog.email), {
      target: { value: 'neu@autocore.test' },
    })
    expect(screen.getByRole('checkbox', { name: 'Wien' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Graz' })).not.toBeChecked()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Graz' }))
    fireEvent.click(screen.getByRole('button', { name: deSettings.team.inviteDialog.submit }))

    await waitFor(() =>
      expect(inviteMutateAsync).toHaveBeenCalledWith({
        email: 'neu@autocore.test',
        role: 'TECH',
        siteIds: ['site-wien', 'site-graz'],
      }),
    )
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

  it('shows the member sites in the details sheet and saves the new selection (AUT-1647)', async () => {
    setSitesMutateAsync.mockResolvedValueOnce({ siteIds: ['site-wien', 'site-graz'] })
    openSheet()

    expect(await screen.findByRole('checkbox', { name: 'Wien' })).toBeChecked()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Graz' }))

    await waitFor(() =>
      expect(setSitesMutateAsync).toHaveBeenCalledWith({
        id: 'member-1',
        siteIds: ['site-wien', 'site-graz'],
      }),
    )
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(deSettings.team.toast.sitesUpdated))
  })

  it('removes a site from the member and reports a failed save (AUT-1647)', async () => {
    setSitesMutateAsync.mockRejectedValueOnce(new Error('boom'))
    openSheet()

    fireEvent.click(await screen.findByRole('checkbox', { name: 'Wien' }))

    await waitFor(() =>
      expect(setSitesMutateAsync).toHaveBeenCalledWith({ id: 'member-1', siteIds: [] }),
    )
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deSettings.team.toast.sitesFailed))
  })

  it('shows the load error for the sites in the details sheet (AUT-1647)', async () => {
    siteState.loadError = new Error('down')
    openSheet()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })
})
