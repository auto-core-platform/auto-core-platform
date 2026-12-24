import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { EXPORT_REQUEST_TIMEOUT_MS } from '@/api/request-timeout'
import { triggerBlobDownload } from '@/lib/download'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { CustomerDetailResponse } from '../customer-detail-model'
import { CustomerGdprCard } from './CustomerGdprCard'
import { matchesCustomerName } from './erase-confirmation'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))
let mockRole: Parameters<typeof accessForRole>[0] = 'ADMIN'
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mockRole) }))
const receivables = vi.hoisted(() => ({
  value: { data: { invoiceCount: 0, totalOutstanding: '0' } as unknown, isError: false, refetch: vi.fn() },
}))
vi.mock('@/api/receivables', () => ({ useCustomerReceivablesSummary: () => receivables.value }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: 'main' } }) }))
const switchSite = vi.hoisted(() => vi.fn())
vi.mock('@/api/sites', () => ({
  useMySites: () => ({ data: [{ id: 'main' }, { id: 'branch' }] }),
  useSetActiveSite: ({ beforeRescope }: { beforeRescope: () => void }) => ({
    isPending: false,
    mutateAsync: async (siteId: string) => {
      await switchSite(siteId)
      beforeRescope()
    },
  }),
}))

registerGermanUiForTests()

const customer = {
  id: 'c1',
  type: 'PRIVATE',
  first_name: 'Anna',
  last_name: 'Alpin',
  open_sales_orders: [],
  open_workshop_orders: [{ id: 'w1', order_number: 'WA-7', status: 'SCHEDULED', createdAt: '2026-01-01T00:00:00Z' }],
} as unknown as CustomerDetailResponse

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function CurrentPath() {
  return <output data-testid='path'>{useLocation().pathname}</output>
}

function renderCard(url = '/customers/c1') {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <CustomerGdprCard customer={customer} />
        <CurrentPath />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const openDialog = () => fireEvent.click(screen.getByRole('button', { name: 'Daten löschen' }))
const confirmButton = () => screen.getByRole('dialog').querySelector('button[type="submit"]') as HTMLButtonElement
const typeName = (value: string) =>
  fireEvent.change(screen.getByRole('textbox'), { target: { value } })

describe('CustomerGdprCard', () => {
  beforeEach(() => {
    mockRole = 'ADMIN'
    receivables.value = { data: { invoiceCount: 2, totalOutstanding: '120' }, isError: false, refetch: vi.fn() }
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it.each(['SALES', 'ACCOUNTING', 'TECH'] as const)('renders nothing for %s', (role) => {
    mockRole = role
    renderCard()
    expect(screen.queryByTestId('customer-gdpr-card')).toBeNull()
  })

  it.each([
    ['Auskunft herunterladen', 'art15-export', 'auskunft-c1-'],
    ['Daten exportieren', 'art20-export', 'datenexport-c1-'],
  ])('%s downloads %s as a file', async (label, path, prefix) => {
    vi.mocked(fetchWithAuth).mockResolvedValue(json({ customer: {} }))
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: label }))
    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalled())
    expect(fetchWithAuth).toHaveBeenCalledWith(`/api/customers/c1/${path}`, { timeoutMs: EXPORT_REQUEST_TIMEOUT_MS })
    expect(vi.mocked(triggerBlobDownload).mock.calls[0]![1].startsWith(prefix)).toBe(true)
  })

  it('reports a failed download and downloads nothing', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(json({}, 500))
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: 'Auskunft herunterladen' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(triggerBlobDownload).not.toHaveBeenCalled()
  })

  it('shows open items and erases only after the name was typed', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(json({ already_erased: false }, 201))
    renderCard()
    openDialog()
    expect(screen.getByTestId('erase-open-items').textContent).toContain('2 offene Rechnungen')
    expect(screen.getByTestId('erase-open-items').textContent).toContain('WA-7')
    expect(confirmButton().disabled).toBe(true)
    expect(screen.getByTestId('disabled-reason').textContent).toBe('Name des Kunden eingeben')
    typeName('Anna')
    expect(confirmButton().disabled).toBe(true)
    typeName('anna  alpin')
    fireEvent.click(confirmButton())
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Kundendaten gelöscht'))
    expect(fetchWithAuth).toHaveBeenCalledWith('/api/customers/c1/erase', expect.objectContaining({ body: '{}' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('asks to confirm open loaner reservations and sends the confirmation', async () => {
    vi.mocked(fetchWithAuth)
      .mockResolvedValueOnce(json({ code: 'CUSTOMER_ERASE_OPEN_RESERVATIONS', reservations: 'W-1 AB' }, 409))
      .mockResolvedValueOnce(json({ already_erased: false }, 201))
    renderCard()
    openDialog()
    typeName('Anna Alpin')
    fireEvent.click(confirmButton())
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('W-1 AB'))
    expect(confirmButton().disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(confirmButton())
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(fetchWithAuth).toHaveBeenLastCalledWith(
      '/api/customers/c1/erase',
      expect.objectContaining({ body: '{"confirmOpenReservations":true}' }),
    )
  })

  it('links every stored tyre set when the erasure is refused for them', async () => {
    const tyreSets = [
      { id: 's1', number: 'RS-1', href: '/workshop/tyre-storage/s1', siteId: 'main', siteName: 'Zentrale' },
      { id: 's2', number: 'RS-2', href: '/workshop/tyre-storage/s2', siteId: 'main', siteName: 'Zentrale' },
    ]
    vi.mocked(fetchWithAuth).mockResolvedValue(
      json({ code: 'CUSTOMER_ERASE_TYRE_SETS_STORED', count: 2, numbers: 'RS-1, RS-2', tyreSets }, 409),
    )
    renderCard()
    openDialog()
    typeName('Anna Alpin')
    fireEvent.click(confirmButton())
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Reifensätze im Lager (2)'))
    expect(screen.getByRole('link', { name: 'RS-1' }).getAttribute('href')).toBe('/workshop/tyre-storage/s1')
    expect(screen.getByRole('link', { name: 'RS-2' }).getAttribute('href')).toBe('/workshop/tyre-storage/s2')
  })

  it('names the site of a set elsewhere and switches to it before opening the set', async () => {
    const tyreSets = [
      { id: 's2', number: 'RS-2', href: '/workshop/tyre-storage/s2', siteId: 'branch', siteName: 'Filiale' },
      { id: 's3', number: 'RS-3', href: '/workshop/tyre-storage/s3', siteId: 'closed', siteName: 'Lager Nord' },
    ]
    vi.mocked(fetchWithAuth).mockResolvedValue(
      json({ code: 'CUSTOMER_ERASE_TYRE_SETS_STORED', count: 2, numbers: 'RS-2, RS-3', tyreSets }, 409),
    )
    renderCard()
    openDialog()
    typeName('Anna Alpin')
    fireEvent.click(confirmButton())
    fireEvent.click(await screen.findByRole('button', { name: 'RS-2 · Filiale' }))
    // No membership at that site: named, not linked.
    expect(screen.getByText('RS-3 · Lager Nord').closest('a, button')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getByTestId('path').textContent).toBe('/customers/c1')
    await waitFor(() => expect(screen.getByTestId('path').textContent).toBe('/workshop/tyre-storage/s2'))
    expect(switchSite).toHaveBeenCalledWith('branch')
  })

  it('blocks the erasure and offers a reload while open invoices cannot be loaded', () => {
    receivables.value = { data: undefined, isError: true, refetch: vi.fn() }
    renderCard()
    openDialog()
    typeName('Anna Alpin')
    expect(confirmButton().disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Erneut laden' }))
    expect(receivables.value.refetch).toHaveBeenCalled()
  })

  it('opens the dialog from the Strg+K link ?action=customer.gdprErase', async () => {
    renderCard('/customers/c1?action=customer.gdprErase')
    expect((await screen.findByRole('dialog')).textContent).toContain('Daten unwiderruflich löschen')
  })
})

describe('matchesCustomerName', () => {
  it('never matches an empty name', () => {
    expect(matchesCustomerName('', '')).toBe(false)
  })
})
