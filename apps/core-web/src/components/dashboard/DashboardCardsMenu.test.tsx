import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'
import { DashboardWidgetsScopeContext } from '@/features/dashboard-widgets/dashboard-widgets-scope'
import { registerGermanUiForTests } from '@/test/german-ui'
import { DashboardCardsMenu } from './DashboardCardsMenu'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({ fetchWithAuth: vi.fn(), access: null as Access | null, sites: [] as { id: string }[] }))

vi.mock('@/access/use-access', () => ({ useAccess: () => mocks.access ?? accessForRole(null) }))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { effectiveCapabilities: { pickerl57a: true }, onlineBookingEnabled: false } }),
}))
vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetchWithAuth }))
vi.mock('@/api/sites', () => ({ useMySites: () => ({ data: mocks.sites }) }))

function renderMenu(tenantId: string | null = 'tenant-1') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DashboardWidgetsScopeContext.Provider value={{ userKey: 'user-1', tenantId }}>
        <MemoryRouter initialEntries={['/dashboard?action=dashboard.toggleCards']}>
          <DashboardCardsMenu />
        </MemoryRouter>
      </DashboardWidgetsScopeContext.Provider>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  mocks.access = null
  mocks.sites = []
  vi.clearAllMocks()
})

describe('DashboardCardsMenu (AUT-2851)', () => {
  it('lists only the cards the role may see and reflects what is hidden', async () => {
    mocks.access = accessForRole('SALES')
    mocks.fetchWithAuth.mockImplementation(async () => new Response(JSON.stringify({ hidden: ['pickerl'] })))

    renderMenu()

    expect(await screen.findByRole('menuitemcheckbox', { name: 'Pickerl' })).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByRole('menuitemcheckbox', { name: 'Gewährleistung' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByRole('menuitemcheckbox', { name: 'Online-Anfragen' })).not.toBeInTheDocument()
  })

  it.each([
    ['one site', 1, false],
    ['two sites', 2, true],
  ])('offers the management cards, the site comparison only from two sites on (%s)', async (_label, count, comparesSites) => {
    mocks.access = accessForRole('ADMIN')
    mocks.sites = Array.from({ length: count }, (_, index) => ({ id: `site-${index}` }))
    mocks.fetchWithAuth.mockImplementation(async () => new Response(JSON.stringify({ hidden: [] })))

    renderMenu()

    expect(await screen.findByRole('menuitemcheckbox', { name: 'Umsatz diesen Monat' })).toBeInTheDocument()
    expect(screen.getByRole('menuitemcheckbox', { name: 'Forderungen' })).toBeInTheDocument()
    expect(screen.queryAllByRole('menuitemcheckbox', { name: 'Werkstatt je Standort' })).toHaveLength(comparesSites ? 1 : 0)
  })

  it('saves a hidden card with PUT', async () => {
    mocks.access = accessForRole('SALES')
    mocks.fetchWithAuth.mockImplementation(async () => new Response(JSON.stringify({ hidden: [] })))

    renderMenu()
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Pickerl' }))

    await waitFor(() =>
      expect(mocks.fetchWithAuth).toHaveBeenCalledWith(
        '/api/dashboard-widgets/hidden-cards',
        expect.objectContaining({ method: 'PUT', body: JSON.stringify({ card: 'pickerl', hidden: true }) }),
      ),
    )
  })

  it('offers nothing without a tenant, where the choice cannot be stored', async () => {
    mocks.access = accessForRole('SALES')

    renderMenu(null)

    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(mocks.fetchWithAuth).not.toHaveBeenCalled()
  })

  it('offers nothing to a member without any fixed card', async () => {
    mocks.fetchWithAuth.mockImplementation(async () => new Response(JSON.stringify({ hidden: [] })))

    renderMenu()

    await waitFor(() => expect(mocks.fetchWithAuth).toHaveBeenCalled())
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
