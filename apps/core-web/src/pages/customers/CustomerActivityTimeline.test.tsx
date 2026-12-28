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
    expect(screen.getByText('Gesendet')).toBeInTheDocument()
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

describe('CustomerActivityTimeline old and new value (AUT-4447)', () => {
  const change = (summary: Record<string, unknown>) => ({
    ...item,
    id: 'audit-1',
    type: 'audit',
    title: 'UPDATE',
    ref_link: null,
    summary: { action: 'UPDATE', ...summary },
  })

  it('shows old and new value of a changed field and only the name where none is kept', async () => {
    renderTimeline([
      change({
        changed_fields: ['phone', 'contact_email_ok', 'custom_fields'],
        values: { phone: { from: '0664 1', to: '0664 2' }, contact_email_ok: { from: false, to: true } },
      }),
    ])

    const line = await screen.findByText(/0664 2/)
    expect(line).toHaveTextContent(`${deCustomers.detail.fieldLabels.phone}: 0664 1 → 0664 2`)
    expect(line).toHaveTextContent(`${deCustomers.detail.fieldLabels.contact_email_ok}: Nein → Ja`)
    expect(line).toHaveTextContent(deCustomers.detail.fieldLabels.custom_fields)
  })

  it('shows old and new value of the payer requirements and the default payer', async () => {
    renderTimeline([
      change({
        changed_fields: ['requires_order_number', 'requires_approval', 'default_bill_to_customer_id'],
        values: {
          requires_order_number: { from: false, to: true },
          requires_approval: { from: true, to: false },
          default_bill_to_customer_id: { from: null, to: 'Leasing GmbH' },
        },
      }),
    ])

    const labels = deCustomers.detail.fieldLabels
    const line = await screen.findByText(/Leasing GmbH/)
    expect(line).toHaveTextContent(`${labels.requires_order_number}: Nein → Ja`)
    expect(line).toHaveTextContent(`${labels.requires_approval}: Ja → Nein`)
    expect(line).toHaveTextContent(`${labels.default_bill_to_customer_id}: — → Leasing GmbH`)
  })

  it('shows no value for an erased customer', async () => {
    renderTimeline([change({ changed_fields: ['phone'] })])

    expect(await screen.findByText(deCustomers.detail.fieldLabels.phone)).not.toHaveTextContent('→')
  })
})

describe('CustomerActivityTimeline contacts (AUT-3671)', () => {
  it('shows Pickerl contacts and warranty follow-ups with result, person, note and link', async () => {
    renderTimeline([
      {
        ...item,
        id: 'log-1',
        type: 'pickerl_contact',
        title: 'VW Golf (W-1)',
        ref_link: '/vehicles/veh-1',
        summary: {
          channel: 'PHONE',
          outcome: 'APPOINTMENT_BOOKED',
          actor_name: 'Max Berater',
          note: 'Kommt am 8.1.',
          follow_up_on: '2026-01-08',
        },
      },
      {
        ...item,
        id: 'fu-1',
        type: 'warranty_follow_up',
        title: 'Opel Astra',
        ref_link: '/vehicle-stock/sales/sale-1',
        summary: { outcome: 'NO_ANSWER', actor_name: null, note: null, follow_up_on: null },
      },
    ])

    expect(await screen.findByRole('link', { name: 'VW Golf (W-1)' })).toHaveAttribute('href', '/vehicles/veh-1')
    expect(screen.getByText('Pickerl-Kontakt')).toBeInTheDocument()
    expect(screen.getByText('Telefon · Termin vereinbart · Max Berater · Wiedervorlage 08.01.2026')).toBeInTheDocument()
    expect(screen.getByText('Kommt am 8.1.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Opel Astra' })).toHaveAttribute('href', '/vehicle-stock/sales/sale-1')
    expect(screen.getByText('Nicht erreicht')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Kontakte' })).toBeInTheDocument()
  })
})
