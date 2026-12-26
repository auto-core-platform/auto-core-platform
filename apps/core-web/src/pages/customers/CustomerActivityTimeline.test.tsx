import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { customerKeys } from '@/api/customers'
import { markInfiniteListStale } from '@/lib/infinite-list-query'
import { deCustomers } from '@/test/de-customers'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CustomerActivityTimeline } from './CustomerActivityTimeline'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

const session = vi.hoisted(() => ({ dunningEnabled: false }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: session }) }))

registerGermanUiForTests()

const REFRESH = 'Liste aktualisieren'
const item = {
  id: 'inv-1',
  type: 'invoice',
  occurred_at: '2026-11-20T10:00:00.000Z',
  title: 'RE-1',
  ref_id: 'inv-1',
  ref_link: '/sales/invoices/inv-1',
  summary: { status: 'FINALIZED', total_gross: 1 },
}

function renderTimeline(data: unknown[], hasNextPage = false) {
  vi.mocked(fetchWithAuth).mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ data, meta: { nextCursor: hasNextPage ? 'next' : null, hasNextPage, limit: 25 } }),
  } as Response)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CustomerActivityTimeline customerId='c1' />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return client
}

beforeEach(() => vi.mocked(fetchWithAuth).mockReset())
afterEach(cleanup)

describe('CustomerActivityTimeline refresh notice (AUT-2476)', () => {
  it('shows "Liste aktualisieren" for a stale list with rows', async () => {
    const client = renderTimeline([item])
    await screen.findByText('RE-1')
    markInfiniteListStale(client, customerKeys.activity('c1', []))
    expect(await screen.findByRole('button', { name: REFRESH })).toBeInTheDocument()
  })

  it('shows no "Liste aktualisieren" for a stale list without rows', async () => {
    const client = renderTimeline([])
    await screen.findByText(deCustomers.activity.empty)
    markInfiniteListStale(client, customerKeys.activity('c1', []))
    await waitFor(() => expect(client.getQueryState(customerKeys.activity('c1', []))?.isInvalidated).toBe(true))
    expect(screen.queryByRole('button', { name: REFRESH })).not.toBeInTheDocument()
  })
})

describe('CustomerActivityTimeline credit note status (AUT-2954)', () => {
  it('reads a reversed credit note as "Storniert", not as a returned payment', async () => {
    renderTimeline([{ ...item, type: 'credit_note', title: 'GS-1', summary: { status: 'REVERSED' } }])

    expect(await screen.findByText('Storniert')).toBeInTheDocument()
    expect(screen.queryByText('Rückgebucht')).not.toBeInTheDocument()
  })
})

describe('CustomerActivityTimeline auto-load (AUT-2837)', () => {
  const observe = vi.fn()
  beforeEach(() => {
    observe.mockReset()
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe = observe
        disconnect() {}
      },
    )
  })
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    { width: 390, observed: 0 },
    { width: 768, observed: 0 },
    { width: 1024, observed: 1 },
  ])('watches the end of the list $observed time(s) at $width px', async ({ width, observed }) => {
    vi.stubGlobal('innerWidth', width)
    renderTimeline([item], true)
    await screen.findByRole('button', { name: deCustomers.activity.loadMore })
    expect(observe).toHaveBeenCalledTimes(observed)
  })
})

describe('CustomerActivityTimeline dunning notices (AUT-1083)', () => {
  afterEach(() => {
    session.dunningEnabled = false
  })

  const dunning = {
    ...item,
    type: 'dunning_notice',
    title: 'MA-2026-0001',
    ref_link: null,
    summary: { status: 'SENT', level: 1, channel: 'POST', total_gross: 100 },
  }

  it('shows number, level, way of sending and status of a sent notice', async () => {
    renderTimeline([dunning])

    expect(await screen.findByText('MA-2026-0001')).toBeInTheDocument()
    expect(screen.getByText('Mahnung')).toBeInTheDocument()
    expect(screen.getByText(/Mahnstufe 1 · Post/)).toBeInTheDocument()
  })

  it('names level 0 a payment reminder and shows the cancel reason', async () => {
    renderTimeline([{ ...dunning, summary: { status: 'CANCELLED', level: 0, reason: 'Falsche Adresse' } }])

    expect(await screen.findByText(/Zahlungserinnerung · Falsche Adresse/)).toBeInTheDocument()
    expect(screen.getByText('Storniert')).toBeInTheDocument()
  })

  it('offers the "Mahnungen" filter only while dunning is on', async () => {
    renderTimeline([])
    await screen.findByText(deCustomers.activity.empty)
    expect(screen.queryByRole('button', { name: 'Mahnungen' })).not.toBeInTheDocument()
    cleanup()

    session.dunningEnabled = true
    renderTimeline([])
    expect(await screen.findByRole('button', { name: 'Mahnungen' })).toBeInTheDocument()
  })
})
