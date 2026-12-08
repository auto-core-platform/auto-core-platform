import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { useAuthSession } from '@/api/auth-session'
import { usePlatformTenants } from '@/api/platform-tenants'
import dePlatform from '../../../../../locales/de/platform.json'
import PlatformTenantsPage from './PlatformTenantsPage'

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
        createdAt: '2026-04-23T10:00:00.000Z',
        updatedAt: '2026-04-23T10:00:00.000Z',
      },
    ],
    meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
  },
  error: null,
  isLoading: false,
  refetch: vi.fn(),
}

vi.mock('@/api/auth-session', () => ({
  useAuthSession: vi.fn(),
}))

vi.mock('@/api/platform-tenants', () => ({
  usePlatformTenants: vi.fn(() => platformTenantsResult),
  useCreatePlatformTenant: vi.fn(() => ({ mutateAsync: createMutateAsync, isPending: false })),
  useUpdatePlatformTenant: vi.fn(() => ({ mutateAsync: updateMutateAsync, isPending: false })),
  useInvitePlatformTenantAdmin: vi.fn(() => ({ mutateAsync: inviteMutateAsync, isPending: false })),
}))

describe('PlatformTenantsPage', () => {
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
    expect(vi.mocked(usePlatformTenants)).toHaveBeenCalledWith({
      includeInactive: true,
      limit: 100,
    })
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

  it('creates tenants without a plan field in the dialog or payload', () => {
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

    expect(createMutateAsync).toHaveBeenCalledWith({
      name: 'South Branch',
      slug: 'south-branch',
    })
    expect(createMutateAsync.mock.calls[0][0]).not.toHaveProperty('plan')
  })

  it('warns about a similar tenant name; cancel does not create, confirm creates', async () => {
    vi.mocked(useAuthSession).mockReturnValue({
      data: { platformRole: 'SUPER_ADMIN' },
      isLoading: false,
    } as ReturnType<typeof useAuthSession>)
    createMutateAsync.mockClear()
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
    fireEvent.change(within(dialog).getByLabelText(dePlatform.tenants.form.name), {
      target: { value: 'north branch GmbH' },
    })
    fireEvent.change(within(dialog).getByLabelText(dePlatform.tenants.form.slug), {
      target: { value: 'north-branch-2' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: dePlatform.tenants.createDialog.submit }))

    expect(within(dialog).getByTestId('platform-tenant-similar-warning')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: /North Branch \(north-branch,/ })).toBeInTheDocument()
    expect(createMutateAsync).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole('button', { name: dePlatform.tenants.similar.cancel }))
    expect(within(dialog).queryByTestId('platform-tenant-similar-warning')).not.toBeInTheDocument()
    expect(createMutateAsync).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole('button', { name: dePlatform.tenants.createDialog.submit }))
    fireEvent.click(within(dialog).getByRole('button', { name: dePlatform.tenants.similar.confirm }))
    await waitFor(() =>
      expect(createMutateAsync).toHaveBeenCalledWith({ name: 'north branch GmbH', slug: 'north-branch-2' }),
    )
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
    })
    inviteMutateAsync.mockResolvedValue({})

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
        data: { email: 'chef@example.com', role: 'ADMIN' },
      }),
    )
    expect(await screen.findByText(dePlatform.tenants.editSheet.title)).toBeInTheDocument()
    expect(screen.getByTestId('platform-tenant-invite')).toBeInTheDocument()
  })

  it('invites an admin from the detail and hides the empty hint once a member exists', async () => {
    vi.mocked(useAuthSession).mockReturnValue({
      data: { platformRole: 'SUPER_ADMIN' },
      isLoading: false,
    } as ReturnType<typeof useAuthSession>)
    inviteMutateAsync.mockResolvedValue({})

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
