import type { FixtureRole } from '@/access/role-permissions'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage, ensureNamespaceLoaded } from '@/lib/i18n'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { GlobalSearch } from './GlobalSearch'
import * as searchHook from '@/hooks/useGlobalSearch'
import * as authSession from '@/api/auth-session'
import { useWorkshopOrder } from '@/api/workshop'
import { recentItemsKey, readRecentItems } from './global-search/global-search-recent'

const mockNavigate = vi.fn()
const authClaims = vi.hoisted(() => ({ role: 'ADMIN' }))
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => mockNavigate }
})

vi.mock('@/hooks/useGlobalSearch')
vi.mock('@/api/auth-session', async (original) => ({ ...await original<typeof import('@/api/auth-session')>(), useAuthSession: vi.fn() }))
const accessState = vi.hoisted(() => ({ role: 'ADMIN' as FixtureRole }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(accessState.role) }
})
vi.mock('@/api/sites', () => ({
  useMySites: () => ({ data: [{ id: 'site-1', code: 'W', name: 'Wien', legalEntityId: 'le-1' }] }),
}))
vi.mock('@/auth/AuthProvider', () => ({
  useAuth: () => ({ claims: authClaims }),
}))
vi.mock('@/api/workshop', async () => {
  const actual = await vi.importActual<typeof import('@/api/workshop')>('@/api/workshop')
  return {
    ...actual,
    useWorkshopOrder: vi.fn(() => ({ data: undefined, isLoading: false })),
    useGenerateWorkshopPdf: () => ({ mutateAsync: vi.fn() }),
    useAssignBoard: () => ({ mutateAsync: vi.fn() }),
    useUpdateWorkshopTask: () => ({ mutateAsync: vi.fn() }),
    useUpdateWorkshopOrder: () => ({ mutateAsync: vi.fn() }),
    useWorkshopResources: () => ({ data: undefined, isLoading: false }),
  }
})
vi.mock('@/api/customers', async () => {
  const actual = await vi.importActual<typeof import('@/api/customers')>('@/api/customers')
  return { ...actual, useCustomer: () => ({ data: undefined, isLoading: false }) }
})
vi.mock('@/api/vehicles', async () => {
  const actual = await vi.importActual<typeof import('@/api/vehicles')>('@/api/vehicles')
  return { ...actual, useVehicle: () => ({ data: undefined, isLoading: false }) }
})
vi.mock('@/api/workshop-estimates', () => ({
  workshopEstimateKeys: { all: ['workshop', 'estimates'] },
  draftPreviewState: () => ({ total: null, hasNoLines: false }),
  useWorkshopOrderEstimate: () => ({ data: undefined, isLoading: false }),
  useWorkshopEstimateVersion: () => ({ data: undefined, isLoading: false }),
}))
vi.mock('@/api/tyre-storage', () => ({
  useTyreSet: () => ({ data: undefined, isLoading: false }),
  useDueTyreSets: () => ({ data: undefined, isLoading: false }),
}))
vi.mock('@/api/useCreditNotes', async () => {
  const actual = await vi.importActual<typeof import('@/api/useCreditNotes')>('@/api/useCreditNotes')
  return { ...actual, useCreditNote: () => ({ data: undefined, isLoading: false }) }
})
vi.mock('@/pages/customers/use-customer-delete-handler', () => ({
  useCustomerDeleteHandler: () => vi.fn(),
}))
vi.mock('@/pages/sales-orders/use-sales-order-delete-handler', () => ({
  useSalesOrderDeleteHandler: () => vi.fn(),
}))
vi.mock('@/api/sales-orders', async () => {
  const actual = await vi.importActual<typeof import('@/api/sales-orders')>('@/api/sales-orders')
  return { ...actual, useSalesOrder: () => ({ data: undefined, isLoading: false }) }
})

const PLACEHOLDER = 'Search parts, customers, vehicles, jobs…'
const MECHANIC_PLACEHOLDER = 'Tasks, plates, jobs…'
const customer = {
  type: 'customer' as const,
  id: 'cust-123',
  title: 'Max Mustermann',
  subtitle: 'max@mustermann.at',
  href: '/customers/cust-123',
  score: 1,
}

function mockSession(activeRole: 'ADMIN' | 'SALES' | 'TECH' = 'ADMIN') {
  accessState.role = activeRole
  vi.mocked(authSession.useAuthSession).mockReturnValue({
    data: {
      userId: 'user-1',
      activeTenant: { id: 'tenant-1' },
      activeRole,
      activeSiteId: 'site-1',
      platformRole: undefined,
    },
  } as unknown as ReturnType<typeof authSession.useAuthSession>)
}

function mockSearch(overrides: Partial<ReturnType<typeof searchHook.useGlobalSearch>> = {}) {
  vi.mocked(searchHook.useGlobalSearch).mockReturnValue({
    groups: [],
    isLoading: false,
    isSearching: false,
    error: null,
    ...overrides,
  })
}

function renderPalette(onOpenChange = vi.fn()) {
  renderWithQueryClient(
    <MemoryRouter>
      <GlobalSearch open={true} onOpenChange={onOpenChange} />
    </MemoryRouter>,
  )
  return { onOpenChange, input: screen.getByPlaceholderText(accessState.role === 'TECH' ? MECHANIC_PLACEHOLDER : PLACEHOLDER) }
}

describe('GlobalSearch', () => {
  beforeEach(async () => {
    await changeUiLanguage('en')
    await ensureNamespaceLoaded('settings')
    vi.clearAllMocks()
    window.localStorage.clear()
    authClaims.role = 'ADMIN'
    mockSession()
    mockSearch()
  })

  afterEach(cleanup)

  it('renders the placeholder and no dialog description (AUT-2456)', () => {
    renderPalette()

    expect(screen.getByPlaceholderText(PLACEHOLDER)).toBeInTheDocument()
    expect(screen.queryByText('Jump to a part, customer, vehicle, job, or command.')).not.toBeInTheDocument()
  })

  it.each(['TECH', 'ADMIN'])(
    'offers only tyre measurement context to a TECH session with %s claims without loading the office order',
    (claimsRole) => {
      mockSession('TECH')
      authClaims.role = claimsRole
      renderWithQueryClient(
        <MemoryRouter initialEntries={['/workshop/orders/order-1']}>
          <GlobalSearch open={true} onOpenChange={vi.fn()} />
        </MemoryRouter>,
      )

      expect(useWorkshopOrder).toHaveBeenCalledWith('')
      expect(vi.mocked(useWorkshopOrder).mock.calls.every(([id]) => id === '')).toBe(true)
      // The record action and the tyre storage search (AUT-4182).
      expect(screen.getAllByRole('option')).toHaveLength(2)
      fireEvent.click(screen.getByText('Record tyre measurement'))
      expect(mockNavigate).toHaveBeenCalledWith('/workshop/orders/order-1?action=recordTyreMeasurement')
      expect(screen.queryByText('Print job card')).not.toBeInTheDocument()
    },
  )

  it('lists the prefix filters without a paragraph while the input is empty', () => {
    renderPalette()

    expect(screen.queryByText('Search one type with a prefix:')).not.toBeInTheDocument()
    expect(screen.getByText('fz:')).toBeInTheDocument()
  })

  it('opens the result and closes the palette on select', () => {
    mockSearch({ groups: [{ type: 'customer', results: [customer] }] })
    const { input, onOpenChange } = renderPalette()
    fireEvent.change(input, { target: { value: 'Mustermann' } })

    fireEvent.click(screen.getByText('Max Mustermann'))

    expect(mockNavigate).toHaveBeenCalledWith('/customers/cust-123')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('remembers the opened result per user and tenant, without extra fields', () => {
    mockSearch({ groups: [{ type: 'customer', results: [{ ...customer, siteId: 'site-1' }] }] })
    const { input } = renderPalette()
    fireEvent.change(input, { target: { value: 'Mustermann' } })

    fireEvent.click(screen.getByText('Max Mustermann'))

    expect(readRecentItems(recentItemsKey('user-1', 'tenant-1'))).toEqual([
      {
        type: 'customer',
        id: 'cust-123',
        title: 'Max Mustermann',
        subtitle: 'max@mustermann.at',
        href: '/customers/cust-123',
      },
    ])
  })

  it('shows recently opened items first when the input is empty and removes one on request', () => {
    window.localStorage.setItem(
      recentItemsKey('user-1', 'tenant-1'),
      JSON.stringify([{ ...customer, score: undefined }]),
    )
    renderPalette()

    expect(screen.getByText('Recently opened')).toBeInTheDocument()
    expect(screen.getByText('Max Mustermann')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Remove “Max Mustermann”/ }))

    expect(screen.queryByText('Max Mustermann')).not.toBeInTheDocument()
    expect(readRecentItems(recentItemsKey('user-1', 'tenant-1'))).toEqual([])
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('opens in a new tab with Cmd+Enter and in the app with Enter', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    mockSearch({ groups: [{ type: 'customer', results: [customer] }] })
    const { input } = renderPalette()
    fireEvent.change(input, { target: { value: 'Mustermann' } })

    fireEvent.keyDown(input, { key: 'Enter', metaKey: true })
    expect(open).toHaveBeenCalledWith('/customers/cust-123', '_blank', 'noopener,noreferrer')
    expect(mockNavigate).not.toHaveBeenCalled()

    // The palette closes on select in the app; a fresh open keeps the plain Enter path honest.
    cleanup()
    mockSearch({ groups: [{ type: 'customer', results: [customer] }] })
    const reopened = renderPalette()
    fireEvent.change(reopened.input, { target: { value: 'Mustermann' } })
    fireEvent.keyDown(reopened.input, { key: 'Enter' })
    expect(mockNavigate).toHaveBeenCalledWith('/customers/cust-123')
    open.mockRestore()
  })

  it('offers the sidebar entries of the role and the settings tabs when typing', () => {
    const { input } = renderPalette()

    expect(screen.getByText('Credit Notes')).toBeInTheDocument()

    fireEvent.change(input, { target: { value: 'team' } })
    expect(screen.getByText('Team')).toBeInTheDocument()
  })

  it('hides entries the role may not open', () => {
    mockSession('SALES')
    renderPalette()

    expect(screen.queryByText('Export Readiness')).not.toBeInTheDocument()
    expect(screen.getByText('Credit Notes')).toBeInTheDocument()
    expect(screen.getByText('Dashboard')).toBeInTheDocument()
  })

  it('shows only entities for a prefix filter', () => {
    mockSearch({ groups: [{ type: 'customer', results: [customer] }] })
    const { input } = renderPalette()

    fireEvent.change(input, { target: { value: 'k:Mustermann' } })

    expect(screen.getByText('Max Mustermann')).toBeInTheDocument()
    expect(screen.queryByText('Create Sales Order')).not.toBeInTheDocument()
  })

  it('shows no subtitle or hint paragraph under the search field (AUT-2456)', () => {
    renderPalette()

    expect(screen.queryByText(/Jump to a part, customer/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Search one type with a prefix/)).not.toBeInTheDocument()
    expect(screen.getByRole('dialog')).not.toHaveAttribute('aria-describedby')
  })

  it('shows one short line when nothing matches (AUT-2456)', () => {
    const { input } = renderPalette()

    fireEvent.change(input, { target: { value: 'zzz unknown' } })

    expect(screen.getByText('No results for “zzz unknown”.')).toBeInTheDocument()
    expect(screen.queryByText(/Try a part number/)).not.toBeInTheDocument()
  })

  it('lists similarity hits under "Did you mean" instead of the empty hint', () => {
    mockSearch({
      groups: [
        {
          type: 'customer',
          results: [
            {
              type: 'customer',
              id: 'c1',
              title: 'Max Mustermann',
              subtitle: null,
              href: '/customers/c1',
              score: 0.3,
              fuzzy: true,
            },
          ],
        },
      ],
    })
    const { input } = renderPalette()
    fireEvent.change(input, { target: { value: 'Musterman' } })

    const group = screen.getByTestId('global-search-did-you-mean')
    expect(group).toHaveTextContent('Did you mean …')
    expect(group).toHaveTextContent('Max Mustermann')
    expect(screen.queryByText(/No results for/)).not.toBeInTheDocument()
  })

  it('keeps exact hits in their type group and shows no "Did you mean" group without similarity hits', () => {
    mockSearch({
      groups: [
        {
          type: 'customer',
          results: [
            { type: 'customer', id: 'c1', title: 'Max Mustermann', subtitle: null, href: '/customers/c1', score: 1 },
          ],
        },
      ],
    })
    const { input } = renderPalette()
    fireEvent.change(input, { target: { value: 'Mustermann' } })

    expect(screen.getByText('Max Mustermann')).toBeInTheDocument()
    expect(screen.queryByTestId('global-search-did-you-mean')).not.toBeInTheDocument()
  })

  it('shows no hint while loading or after a failed request', () => {
    mockSearch({ isLoading: true, isSearching: true })
    const { input } = renderPalette()
    fireEvent.change(input, { target: { value: 'zzz unknown' } })
    expect(screen.queryByText(/No results for/)).not.toBeInTheDocument()

    cleanup()
    mockSearch({ error: new Error('Network error') })
    const second = renderPalette()
    fireEvent.change(second.input, { target: { value: 'zzz unknown' } })
    expect(screen.getByText('Search is temporarily unavailable.')).toBeInTheDocument()
    expect(screen.queryByText(/No results for/)).not.toBeInTheDocument()
  })

  it('opens the workshop command mode from the palette and returns to search', () => {
    renderPalette()

    fireEvent.click(screen.getByText('Workshop command (text or voice)'))
    expect(screen.getByLabelText('Sentence')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Back to search' }))
    expect(screen.getByPlaceholderText(PLACEHOLDER)).toBeInTheDocument()
  })

  it('keeps the workshop command mode away from techs', () => {
    mockSession('TECH')
    renderPalette()

    expect(screen.queryByText('Workshop command (text or voice)')).not.toBeInTheDocument()
  })

  it('routes Create Sales Order to the new sales order form', () => {
    const { input } = renderPalette()

    fireEvent.change(input, { target: { value: 'sales order' } })
    fireEvent.click(screen.getByText('Create Sales Order'))

    expect(mockNavigate).toHaveBeenCalledWith('/sales-orders/new')
  })
})
