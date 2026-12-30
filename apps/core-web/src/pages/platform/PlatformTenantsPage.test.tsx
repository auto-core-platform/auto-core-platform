import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthSession } from '@/api/auth-session'
import { type PlatformTenant, usePlatformTenantMembers, usePlatformTenants } from '@/api/platform-tenants'
import deErrors from '../../../../../locales/de/errors.json'
import dePlatform from '../../../../../locales/de/platform.json'
import PlatformTenantsPage from './PlatformTenantsPage'
import { pageOpenSetupTenants, parseTenantStatusFilter } from './useTenantList'
import { isOnboardingOpen } from './PlatformTenantOnboarding'

const createMutateAsync = vi.fn()
const updateMutateAsync = vi.fn()
const inviteMutateAsync = vi.fn()

const platformTenantsResult = {
  data: {
    data: [
      {
        id: 'tenant-1',
        name: 'North Branch',
        slug: 'north-branch',
        isActive: true,
        memberCount: 7,
        hasOwner: true,
        onboarding: {
          steps: { company: true, site: true, team: false, workstations: false, accounting: false, firstOrder: false, firstInvoice: false },
          doneCount: 2,
          totalCount: 7,
          nextStep: 'team',
        },
        createdAt: '2026-04-23T10:00:00.000Z',
        updatedAt: '2026-04-23T10:00:00.000Z',
      },
    ],
    meta: { total: 1, page: 1, limit: 10, totalPages: 1 },
  },
  error: null,
  isLoading: false,
  refetch: vi.fn(),
}

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: vi.fn(),
}))

vi.mock('@/api/platform-tenants', () => ({
  fetchPlatformTenants: vi.fn(async () => ({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } })),
  usePlatformTenants: vi.fn(() => platformTenantsResult),
  useCreatePlatformTenant: vi.fn(() => ({ mutateAsync: createMutateAsync, isPending: false })),
  useUpdatePlatformTenant: vi.fn(() => ({ mutateAsync: updateMutateAsync, isPending: false })),
  usePlatformTenantMembers: vi.fn(() => ({
    data: [{ id: 'm1', userId: 'u1', email: 'chef@north.example', displayName: null, role: 'ADMIN', isActive: true, createdAt: '2026-04-23T10:00:00.000Z' }],
    isLoading: false,
    isError: false,
  })),
  useInvitePlatformTenantAdmin: vi.fn(() => ({ mutateAsync: inviteMutateAsync, isPending: false })),
  useResendPlatformTenantInvite: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  usePlatformTenantHistory: vi.fn(() => ({
    data: { data: [] },
    error: null,
    isLoading: false,
    refetch: vi.fn(),
  })),
}))

beforeEach(() => {
  vi.clearAllMocks()
})

const slugInvalidError = {
  response: { status: 400, data: { code: 'PLATFORM_TENANT_SLUG_INVALID', message: 'x' } },
}

function renderAsSuperAdmin() {
  vi.mocked(useAuthSession).mockReturnValue({
    data: { platformRole: 'SUPER_ADMIN' },
    isLoading: false,
  } as ReturnType<typeof useAuthSession>)
  render(
    <MemoryRouter initialEntries={['/platform/tenants']}>
      <Routes>
        <Route path='/platform/tenants' element={<PlatformTenantsPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('PlatformTenantsPage slug field error (AUT-1507)', () => {
  it('shows the slug error at the field when creating with an invalid slug', async () => {
    createMutateAsync.mockRejectedValue(slugInvalidError)
    renderAsSuperAdmin()
    fireEvent.click(screen.getByRole('button', { name: dePlatform.tenants.createButton }))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(dePlatform.tenants.form.name), {
      target: { value: 'Autohaus Gruber' },
    })
    fireEvent.change(within(dialog).getByLabelText(dePlatform.tenants.form.slug), {
      target: { value: 'autohaus-gruber' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: dePlatform.tenants.createDialog.submit }))

    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent(deErrors.codes.PLATFORM_TENANT_SLUG_INVALID)
    expect(within(dialog).getByLabelText(dePlatform.tenants.form.slug)).toHaveAttribute('aria-invalid', 'true')
    expect(within(dialog).getByLabelText(dePlatform.tenants.form.name)).toHaveValue('Autohaus Gruber')

    fireEvent.change(within(dialog).getByLabelText(dePlatform.tenants.form.slug), {
      target: { value: 'autohaus-gruber-2' },
    })
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows the slug error at the field when editing with an invalid slug', async () => {
    updateMutateAsync.mockRejectedValue(slugInvalidError)
    renderAsSuperAdmin()
    fireEvent.click(screen.getByText('North Branch'))
    fireEvent.change(screen.getByLabelText(dePlatform.tenants.form.slug), {
      target: { value: 'Default Workshop' },
    })
    fireEvent.click(screen.getByRole('button', { name: dePlatform.tenants.editSheet.submit }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(deErrors.codes.PLATFORM_TENANT_SLUG_INVALID)
    expect(screen.getByLabelText(dePlatform.tenants.form.slug)).toHaveValue('Default Workshop')
  })
})

describe('PlatformTenantsPage', () => {
  afterEach(() => {
    vi.mocked(usePlatformTenants).mockReturnValue(platformTenantsResult as unknown as ReturnType<typeof usePlatformTenants>)
  })

  it('renders title, data, and top-right + Tenant action for super admins', () => {
    vi.mocked(useAuthSession).mockReturnValue({
      data: {
        platformRole: 'SUPER_ADMIN',
      },
      isLoading: false,
    } as ReturnType<typeof useAuthSession>)

    render(
      <MemoryRouter initialEntries={['/platform/tenants']}>
        <Routes>
          <Route path='/platform/tenants' element={<PlatformTenantsPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByRole('heading', { name: dePlatform.tenants.pageTitle })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: dePlatform.tenants.createButton })).toBeInTheDocument()
    expect(screen.getByText('North Branch')).toBeInTheDocument()
    expect(screen.queryByText('Tarif')).not.toBeInTheDocument()
    expect(screen.getByText(dePlatform.tenants.columns.updatedAt)).toBeInTheDocument()
    expect(vi.mocked(usePlatformTenants)).toHaveBeenCalledWith({
      search: undefined,
      page: 1,
      limit: 10,
      sortField: undefined,
      sortDirection: undefined,
    })
  })

  it('asks the server for the searched page and takes the page count from meta.totalPages', () => {
    vi.mocked(useAuthSession).mockReturnValue({
      data: { platformRole: 'SUPER_ADMIN' },
      isLoading: false,
    } as ReturnType<typeof useAuthSession>)
    vi.mocked(usePlatformTenants).mockReturnValue({
      ...platformTenantsResult,
      data: { ...platformTenantsResult.data, meta: { total: 150, page: 2, limit: 10, totalPages: 15 } },
    } as unknown as ReturnType<typeof usePlatformTenants>)

    render(
      <MemoryRouter initialEntries={['/platform/tenants?page=2&search=tenant-150&sortField=name&sortDirection=desc']}>
        <Routes>
          <Route path='/platform/tenants' element={<PlatformTenantsPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(vi.mocked(usePlatformTenants)).toHaveBeenLastCalledWith({
      search: 'tenant-150',
      page: 2,
      limit: 10,
      sortField: 'name',
      sortDirection: 'desc',
    })
    expect(document.body.textContent).toMatch(/Seite\s*2\s*von\s*15/)
  })

  it('redirects non-super-admin users to the dashboard', () => {
    vi.mocked(useAuthSession).mockReturnValue({
      data: {
        activeRole: 'ADMIN',
      },
      isLoading: false,
    } as ReturnType<typeof useAuthSession>)

    render(
      <MemoryRouter initialEntries={['/platform/tenants']}>
        <Routes>
          <Route path='/platform/tenants' element={<PlatformTenantsPage />} />
          <Route path='/dashboard' element={<div>Dashboard destination</div>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText('Dashboard destination')).toBeInTheDocument()
  })

  it('creates tenants without a plan field in the dialog or payload', async () => {
    vi.mocked(useAuthSession).mockReturnValue({
      data: { platformRole: 'SUPER_ADMIN' },
      isLoading: false,
    } as ReturnType<typeof useAuthSession>)
    createMutateAsync.mockResolvedValue(platformTenantsResult.data.data[0])

    render(
      <MemoryRouter initialEntries={['/platform/tenants']}>
        <Routes>
          <Route path='/platform/tenants' element={<PlatformTenantsPage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: dePlatform.tenants.createButton }))

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByLabelText('Tarif')).not.toBeInTheDocument()

    fireEvent.change(within(dialog).getByLabelText(dePlatform.tenants.form.name), {
      target: { value: 'South Branch' },
    })
    fireEvent.change(within(dialog).getByLabelText(dePlatform.tenants.form.slug), {
      target: { value: 'south-branch' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: dePlatform.tenants.createDialog.submit }))

    await waitFor(() =>
      expect(createMutateAsync).toHaveBeenCalledWith({
        name: 'South Branch',
        slug: 'south-branch',
      }),
    )
    expect(createMutateAsync.mock.calls[0][0]).not.toHaveProperty('plan')
  })

  it('suggests the slug from the name until edited and blocks an invalid slug before any request', () => {
    vi.mocked(useAuthSession).mockReturnValue({
      data: { platformRole: 'SUPER_ADMIN' },
      isLoading: false,
    } as ReturnType<typeof useAuthSession>)
    createMutateAsync.mockClear()

    render(
      <MemoryRouter initialEntries={['/platform/tenants']}>
        <Routes>
          <Route path='/platform/tenants' element={<PlatformTenantsPage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: dePlatform.tenants.createButton }))
    const dialog = screen.getByRole('dialog')
    const name = within(dialog).getByLabelText(dePlatform.tenants.form.name)
    const slug = within(dialog).getByLabelText(dePlatform.tenants.form.slug)

    fireEvent.change(name, { target: { value: 'Autohaus Gruber GmbH' } })
    expect(slug).toHaveValue('autohaus-gruber-gmbh')

    fireEvent.change(slug, { target: { value: 'Autohaus Gruber' } })
    expect(slug).toHaveAttribute('aria-invalid', 'true')
    expect(within(dialog).getByRole('alert')).toHaveTextContent(dePlatform.tenants.form.slugInvalid)
    fireEvent.change(name, { target: { value: 'Anderer Name' } })
    expect(slug).toHaveValue('Autohaus Gruber')

    fireEvent.click(within(dialog).getByRole('button', { name: dePlatform.tenants.createDialog.submit }))
    expect(slug).toBeInvalid()
    expect(createMutateAsync).not.toHaveBeenCalled()
  })

  it('updates tenants without a plan field in the sheet or payload', () => {
    vi.mocked(useAuthSession).mockReturnValue({
      data: { platformRole: 'SUPER_ADMIN' },
      isLoading: false,
    } as ReturnType<typeof useAuthSession>)
    updateMutateAsync.mockResolvedValue({
      ...platformTenantsResult.data.data[0],
      name: 'North Branch Updated',
    })

    render(
      <MemoryRouter initialEntries={['/platform/tenants']}>
        <Routes>
          <Route path='/platform/tenants' element={<PlatformTenantsPage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByText('North Branch'))

    expect(screen.queryByLabelText('Tarif')).not.toBeInTheDocument()

    const nameInput = screen.getByLabelText(dePlatform.tenants.form.name)
    fireEvent.change(nameInput, { target: { value: 'North Branch Updated' } })
    fireEvent.click(screen.getByRole('button', { name: dePlatform.tenants.editSheet.submit }))

    expect(updateMutateAsync).toHaveBeenCalledWith({
      id: 'tenant-1',
      data: {
        name: 'North Branch Updated',
        slug: 'north-branch',
      },
    })
    expect(updateMutateAsync.mock.calls[0][0].data).not.toHaveProperty('plan')
    expect(updateMutateAsync.mock.calls[0][0].data).not.toHaveProperty('isActive')
  })

  it('opens the new tenant detail and invites the first admin after create', async () => {
    vi.mocked(useAuthSession).mockReturnValue({
      data: { platformRole: 'SUPER_ADMIN' },
      isLoading: false,
    } as ReturnType<typeof useAuthSession>)
    createMutateAsync.mockResolvedValue({
      ...platformTenantsResult.data.data[0],
      id: 'tenant-2',
      name: 'South Branch',
      slug: 'south-branch',
      memberCount: 0,
      hasOwner: false,
    })
    // The new tenant is not on the loaded list page; only its member list refetches after the invite.
    const listMembers = vi.mocked(usePlatformTenantMembers).getMockImplementation()!
    let members: unknown[] = []
    vi.mocked(usePlatformTenantMembers).mockImplementation(
      () => ({ data: members, isLoading: false, isError: false }) as ReturnType<typeof usePlatformTenantMembers>,
    )
    inviteMutateAsync.mockImplementation(async () => {
      members = [{ id: 'm2', userId: 'u2', email: 'chef@example.com', displayName: null, role: 'OWNER', isActive: true, createdAt: '2026-04-23T10:00:00.000Z' }]
      return {
        tenantId: 'tenant-2',
        email: 'chef@example.com',
        invitationStatus: 'INVITED',
        emailSent: false,
        inviteLink: 'https://auth.example/set-password',
      }
    })

    render(
      <MemoryRouter initialEntries={['/platform/tenants']}>
        <Routes>
          <Route path='/platform/tenants' element={<PlatformTenantsPage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: dePlatform.tenants.createButton }))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(dePlatform.tenants.form.name), { target: { value: 'South Branch' } })
    fireEvent.change(within(dialog).getByLabelText(dePlatform.tenants.form.slug), { target: { value: 'south-branch' } })
    fireEvent.change(within(dialog).getByLabelText(dePlatform.tenants.createDialog.adminEmail), {
      target: { value: 'chef@example.com' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: dePlatform.tenants.createDialog.submit }))

    await waitFor(() =>
      expect(inviteMutateAsync).toHaveBeenCalledWith({
        id: 'tenant-2',
        data: { email: 'chef@example.com', role: 'OWNER' },
      }),
    )
    expect(await screen.findByText(dePlatform.tenants.editSheet.title)).toBeInTheDocument()
    expect(screen.getByTestId('platform-tenant-invite')).toBeInTheDocument()
    expect(await screen.findByDisplayValue('https://auth.example/set-password')).toBeInTheDocument()
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast.success).toHaveBeenCalledWith(dePlatform.tenants.toast.created)
    expect(toast.warning).toHaveBeenCalledWith(
      dePlatform.tenants.inviteResult.notSent.replace('{{email}}', 'chef@example.com'),
    )
    expect(screen.queryByTestId('platform-tenant-owner-missing')).not.toBeInTheDocument()
    expect(screen.queryByTestId('platform-tenant-invite-empty')).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: dePlatform.tenants.invite.role })).toHaveTextContent(
      dePlatform.tenants.invite.roleAdmin,
    )
    vi.mocked(usePlatformTenantMembers).mockImplementation(listMembers)
  })

  it('shows one toast naming tenant created and failed invitation when the invite fails', async () => {
    vi.mocked(useAuthSession).mockReturnValue({
      data: { platformRole: 'SUPER_ADMIN' },
      isLoading: false,
    } as ReturnType<typeof useAuthSession>)
    createMutateAsync.mockResolvedValue({
      ...platformTenantsResult.data.data[0],
      id: 'tenant-2',
      name: 'South Branch',
      slug: 'south-branch',
      memberCount: 0,
    })
    inviteMutateAsync.mockRejectedValue(new Error('Failed to resolve Firebase user'))
    vi.mocked(toast.error).mockClear()
    vi.mocked(toast.success).mockClear()

    render(
      <MemoryRouter initialEntries={['/platform/tenants']}>
        <Routes>
          <Route path='/platform/tenants' element={<PlatformTenantsPage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: dePlatform.tenants.createButton }))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(dePlatform.tenants.form.name), { target: { value: 'South Branch' } })
    fireEvent.change(within(dialog).getByLabelText(dePlatform.tenants.form.slug), { target: { value: 'south-branch' } })
    fireEvent.change(within(dialog).getByLabelText(dePlatform.tenants.createDialog.adminEmail), {
      target: { value: 'chef@example.com' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: dePlatform.tenants.createDialog.submit }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith(
      dePlatform.tenants.toast.createdInviteFailed.replace('{{email}}', 'chef@example.com'),
    )
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('invites an admin from the detail and hides the empty hint once a member exists', async () => {
    vi.mocked(useAuthSession).mockReturnValue({
      data: { platformRole: 'SUPER_ADMIN' },
      isLoading: false,
    } as ReturnType<typeof useAuthSession>)
    inviteMutateAsync.mockResolvedValue({ tenantId: 'tenant-1', email: 'chef@example.com', emailSent: true })

    render(
      <MemoryRouter initialEntries={['/platform/tenants']}>
        <Routes>
          <Route path='/platform/tenants' element={<PlatformTenantsPage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByText('North Branch'))
    expect(screen.queryByTestId('platform-tenant-invite-empty')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(dePlatform.tenants.invite.email), { target: { value: 'chef@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: dePlatform.tenants.invite.submit }))

    await waitFor(() =>
      expect(inviteMutateAsync).toHaveBeenCalledWith({
        id: 'tenant-1',
        data: { email: 'chef@example.com', role: 'ADMIN' },
      }),
    )
  })

  it.each([
    { activeTenantId: 'tenant-1', locked: true },
    { activeTenantId: 'other-tenant', locked: false },
  ])('deactivate button locked=$locked when the signed-in tenant is $activeTenantId', ({ activeTenantId, locked }) => {
    vi.mocked(useAuthSession).mockReturnValue({
      data: { platformRole: 'SUPER_ADMIN', activeTenant: { id: activeTenantId } },
      isLoading: false,
    } as ReturnType<typeof useAuthSession>)

    render(
      <MemoryRouter initialEntries={['/platform/tenants']}>
        <Routes>
          <Route path='/platform/tenants' element={<PlatformTenantsPage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByText('North Branch'))

    const hint = screen.queryByRole('button', { name: dePlatform.tenants.form.ownTenantHintLabel })
    if (locked) expect(hint).toBeInTheDocument()
    else expect(hint).not.toBeInTheDocument()

    const deactivate = screen.getByRole('button', { name: dePlatform.tenants.deactivate.button })
    if (locked) expect(deactivate).toBeDisabled()
    else expect(deactivate).toBeEnabled()
  })
})

describe('owner missing hint (AUT-3230)', () => {
  const ownerless = {
    ...platformTenantsResult,
    data: { ...platformTenantsResult.data, data: [{ ...platformTenantsResult.data.data[0], hasOwner: false }] },
  }
  afterEach(() => {
    vi.mocked(usePlatformTenants).mockReturnValue(platformTenantsResult as unknown as ReturnType<typeof usePlatformTenants>)
  })

  it('shows Inhaber fehlt in the list and the detail of a tenant without an owner', () => {
    vi.mocked(usePlatformTenants).mockReturnValue(ownerless as unknown as ReturnType<typeof usePlatformTenants>)
    renderAsSuperAdmin()
    expect(screen.getByText(dePlatform.tenants.ownerMissing)).toBeInTheDocument()
    fireEvent.click(screen.getByText('North Branch'))
    const sheet = screen.getByRole('dialog')
    expect(within(sheet).getByText(dePlatform.tenants.ownerMissing)).toBeInTheDocument()
    expect(within(sheet).getByRole('combobox', { name: dePlatform.tenants.invite.role })).toHaveTextContent(
      dePlatform.tenants.invite.roleOwner,
    )
  })

  it('shows no hint and preselects Admin once the tenant has an owner', () => {
    renderAsSuperAdmin()
    fireEvent.click(screen.getByText('North Branch'))
    expect(screen.queryByText(dePlatform.tenants.ownerMissing)).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: dePlatform.tenants.invite.role })).toHaveTextContent(
      dePlatform.tenants.invite.roleAdmin,
    )
  })
})

describe('tenant status filter (AUT-1517)', () => {
  const lastListOptions = () => vi.mocked(usePlatformTenants).mock.calls.filter(([options]) => options?.limit !== 1).at(-1)?.[0]

  it('lists active tenants by default and shows a count per status', () => {
    renderAsSuperAdmin()
    expect(lastListOptions()).not.toHaveProperty('onlyInactive')
    expect(lastListOptions()?.includeInactive).toBeUndefined()
    expect(screen.getByTestId('tenant-status-filter-active')).toHaveAttribute('data-state', 'on')
    expect(screen.getByTestId('tenant-status-filter-all')).toHaveTextContent(`${dePlatform.tenants.statusFilter.all} (1)`)
  })

  it('asks the API for inactive tenants only when Inaktiv is chosen', () => {
    renderAsSuperAdmin()
    fireEvent.click(screen.getByTestId('tenant-status-filter-inactive'))
    expect(lastListOptions()).toMatchObject({ onlyInactive: true })
    expect(screen.getByTestId('tenant-status-filter-inactive')).toHaveAttribute('data-state', 'on')
  })

  it('asks the API for all tenants when Alle is chosen', () => {
    renderAsSuperAdmin()
    fireEvent.click(screen.getByTestId('tenant-status-filter-all'))
    expect(lastListOptions()).toMatchObject({ includeInactive: true })
  })

  it('falls back to Aktiv for an unknown status in the URL', () => {
    expect(parseTenantStatusFilter('bogus')).toBe('active')
    expect(parseTenantStatusFilter(null)).toBe('active')
    expect(parseTenantStatusFilter('inactive')).toBe('inactive')
  })
})

describe('isOnboardingOpen', () => {
  const base = platformTenantsResult.data.data[0]
  const withDone = (doneCount: number): PlatformTenant => ({
    ...base,
    customFieldsEnabled: false,
    publicApiWriteEnabled: false,
    counterCollectiveBillingEnabled: false,
    onboarding: { ...base.onboarding, doneCount, nextStep: null },
  })

  it.each([
    [0, true],
    [6, true],
    [7, false],
  ])('treats %i of 7 steps done as open=%s, so the filter keeps only open tenants', (doneCount, open) => {
    expect(isOnboardingOpen(withDone(doneCount))).toBe(open)
    expect([withDone(doneCount)].filter(isOnboardingOpen)).toHaveLength(open ? 1 : 0)
  })
})

describe('pageOpenSetupTenants', () => {
  const base = platformTenantsResult.data.data[0]
  const tenant = (id: string, doneCount: number): PlatformTenant => ({
    ...base,
    id,
    customFieldsEnabled: false,
    publicApiWriteEnabled: false,
    counterCollectiveBillingEnabled: false,
    onboarding: { ...base.onboarding, doneCount, nextStep: null },
  })
  const loaded = [tenant('a', 7), tenant('b', 0), tenant('c', 3), tenant('d', 7), tenant('e', 6)]

  it.each([
    [1, ['b', 'c'], 2],
    [2, ['e'], 2],
    [9, ['e'], 2],
  ])('page %i of the open tenants lists %j of %i pages and never a finished tenant', (page, ids, pageCount) => {
    const result = pageOpenSetupTenants(loaded, page, 2)
    expect(result.rows.map((row) => row.id)).toEqual(ids)
    expect(result.pageCount).toBe(pageCount)
  })

  it('applies the sort of the URL to the loaded open tenants, newest first without a sort', () => {
    const named = [{ ...tenant('b', 0), name: 'Zeta' }, { ...tenant('c', 3), name: 'Alpha' }]
    expect(pageOpenSetupTenants(named, 1, 10).rows.map((row) => row.name)).toEqual(['Zeta', 'Alpha'])
    expect(pageOpenSetupTenants(named, 1, 10, { sortField: 'name', sortDirection: 'asc' }).rows.map((row) => row.name)).toEqual([
      'Alpha',
      'Zeta',
    ])
    expect(pageOpenSetupTenants(named, 1, 10, { sortField: 'name', sortDirection: 'desc' }).rows.map((row) => row.name)).toEqual([
      'Zeta',
      'Alpha',
    ])
  })

  it('has one empty page when every tenant is set up', () => {
    expect(pageOpenSetupTenants([tenant('a', 7)], 1, 10)).toEqual({ rows: [], pageCount: 1 })
  })
})
