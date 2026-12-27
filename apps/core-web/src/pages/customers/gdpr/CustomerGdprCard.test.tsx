import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import type { CustomerErasureStatus } from '@/api/customer-gdpr'
import { EXPORT_REQUEST_TIMEOUT_MS } from '@/api/request-timeout'
import { triggerBlobDownload } from '@/lib/download'
import { viennaToday } from '@/lib/remaining-days'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { CustomerDetailResponse } from '../customer-detail-model'
import { CustomerGdprCard } from './CustomerGdprCard'
import { matchesCustomerName } from './erase-confirmation'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))
let mockRole: Parameters<typeof accessForRole>[0] = 'ADMIN'
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mockRole) }))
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

type Blocker = CustomerErasureStatus['blockers']['items'][number]
const INVOICE: Blocker = { category: 'OPEN_INVOICE', id: 'inv-1', reference: 'RE-2026-0001', amount: '120.00', currency: 'EUR' }
const ORDER: Blocker = { category: 'OPEN_WORKSHOP_ORDER', id: 'w1', reference: 'WA-7', amount: null, currency: null }
const tyreBlocker = (tyreSet: NonNullable<Blocker['tyreSet']>): Blocker => ({
  category: 'STORED_TYRE_SET',
  id: tyreSet.id,
  reference: tyreSet.number,
  amount: null,
  currency: null,
  tyreSet,
})

function erasureStatus(items: Blocker[] = [], overrides: Partial<CustomerErasureStatus> = {}): CustomerErasureStatus {
  return {
    customerId: 'c1',
    state: items.length > 0 ? 'BLOCKED' : 'ELIGIBLE',
    erased: false,
    dataReturned: false,
    erasureRequestedAt: null,
    erasureResponseDueAt: null,
    erasureResponseCompletedAt: null,
    blockers: { blocked: items.length > 0, totalCount: items.length, totalAmount: '0.00', totalCredit: '0.00', currency: 'EUR', items, countsByCategory: {} },
    tasks: [],
    ...overrides,
  }
}

const PENDING = { erasureRequestedAt: '2026-12-01T12:00:00.000Z', erasureResponseDueAt: '2027-01-01T12:00:00.000Z' }

/** Answers of the status endpoint in order (the last one stays) and of every other call in order. */
function mockApi(statuses: Array<CustomerErasureStatus | Response>, answers: Response[] = []) {
  let read = 0
  vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
    if (!String(url).endsWith('/erasure-status')) return answers.shift() ?? json({}, 500)
    const answer = statuses[Math.min(read++, statuses.length - 1)]!
    return answer instanceof Response ? answer : json(answer)
  })
}

const writes = () => vi.mocked(fetchWithAuth).mock.calls.filter(([, init]) => init?.method === 'POST')

function CurrentPath() {
  return <output data-testid='path'>{useLocation().pathname}</output>
}

function renderCard(url = '/customers/c1') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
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
  fireEvent.change(screen.getByLabelText(/Zur Bestätigung/), { target: { value } })
const nameField = () => screen.findByLabelText(/Zur Bestätigung/)

describe('CustomerGdprCard', () => {
  beforeEach(() => {
    mockRole = 'ADMIN'
    mockApi([erasureStatus()])
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('says that an erased record holds data again and still offers the erasure (AUT-4698)', async () => {
    mockApi([erasureStatus([], { dataReturned: true })])
    renderCard()
    openDialog()
    expect(await screen.findByTestId('gdpr-data-returned')).toHaveProperty(
      'textContent',
      'Wieder Daten vorhanden. Bitte erneut löschen.',
    )
    expect(await nameField()).toBeTruthy()
  })

  it('shows no such line for a record that was never erased (AUT-4698)', async () => {
    renderCard()
    openDialog()
    await nameField()
    expect(screen.queryByTestId('gdpr-data-returned')).toBeNull()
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

  it('erases an unblocked customer only after the name was typed', async () => {
    mockApi([erasureStatus()], [json({ already_erased: false }, 201)])
    renderCard()
    openDialog()
    await nameField()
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
    mockApi(
      [erasureStatus()],
      [json({ code: 'CUSTOMER_ERASE_OPEN_RESERVATIONS', reservations: 'W-1 AB' }, 409), json({ already_erased: false }, 201)],
    )
    renderCard()
    openDialog()
    await nameField()
    typeName('Anna Alpin')
    fireEvent.click(confirmButton())
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('W-1 AB'))
    expect(confirmButton().disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(confirmButton())
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(writes().at(-1)).toEqual([
      '/api/customers/c1/erase',
      expect.objectContaining({ body: '{"confirmOpenReservations":true}' }),
    ])
  })

  it('lists open items and stored tyre sets together with one count and one reason (AUT-2819, AUT-4169)', async () => {
    const set = { id: 's1', number: 'RS-1', href: '/workshop/tyre-storage/s1', siteId: 'main', siteName: 'Zentrale' }
    mockApi([erasureStatus([INVOICE, ORDER, tyreBlocker(set)])])
    renderCard()
    openDialog()
    const summary = await screen.findByTestId('gdpr-erasure-blocked-summary')
    expect(summary.textContent).toContain('Offene Vorgänge: 3')
    expect(summary.textContent).toContain('120,00')
    expect(summary.textContent).toContain('RE-2026-0001')
    expect(summary.textContent).toContain('WA-7')
    expect(screen.getByRole('link', { name: 'RS-1' }).getAttribute('href')).toBe('/workshop/tyre-storage/s1')
    expect(confirmButton().disabled).toBe(true)
    expect(screen.getByTestId('disabled-reason').textContent).toBe('Offene Vorgänge verhindern die sofortige Löschung')
    expect(screen.queryByLabelText(/Zur Bestätigung/)).toBeNull()
  })

  it('adds up receivables and credits apart and per currency (AUT-2819)', async () => {
    const item = (category: Blocker['category'], id: string, amount: string, currency: string): Blocker => ({
      category, id, reference: id, amount, currency,
    })
    mockApi([
      erasureStatus([
        item('OPEN_INVOICE', 'RE-1', '100.10', 'EUR'),
        item('OPEN_INVOICE', 'RE-2', '20.20', 'EUR'),
        item('OPEN_LEGACY_ITEM', 'ALT-1', '80.00', 'CHF'),
        item('OPEN_CREDIT', 'RE-3', '50.00', 'EUR'),
      ]),
    ])
    renderCard()
    openDialog()
    const heading = (await screen.findByTestId('gdpr-erasure-blocked-summary')).querySelector('p')!.textContent!.replace(/\s/g, ' ')
    expect(heading).toMatch(/Forderungen [^,]*120,30[^,]* \+ [^,]*80,00.*, Guthaben .*50,00/)
    expect(heading).not.toContain('250,30')
  })

  it.each([
    ['a credit of an invoice', undefined, false],
    ['a credit from the previous system', true, true],
  ])('names import and closing only for legacy items: %s', async (_name, legacy, shown) => {
    mockApi([erasureStatus([{ category: 'OPEN_CREDIT', id: 'c', reference: 'G-1', amount: '5.00', currency: 'EUR', legacy }])])
    renderCard()
    openDialog()
    const summary = await screen.findByTestId('gdpr-erasure-blocked-summary')
    expect(summary.textContent!.includes('Altbestand abschließen')).toBe(shown)
  })

  it('links an open loaner cost to the loaner page (AUT-3985)', async () => {
    const loanerFee = { id: 'l1', number: 'W-LEIH1', href: '/workshop/loaner-vehicles', siteId: 'main', siteName: 'Zentrale' }
    mockApi([erasureStatus([{ category: 'OPEN_LOANER_FEE', id: 'l1', reference: 'W-LEIH1', amount: null, currency: null, loanerFee }])])
    renderCard()
    openDialog()
    const summary = await screen.findByTestId('gdpr-erasure-blocked-summary')
    expect(summary.textContent).toContain('Leihkosten noch zu verrechnen')
    expect(screen.getByRole('link', { name: 'W-LEIH1' }).getAttribute('href')).toBe('/workshop/loaner-vehicles')
  })

  it.each([
    ['a fully credited order', true, true],
    ['an order in work', undefined, false],
  ])('says how to clear only credited work: %s', async (_name, credited, shown) => {
    mockApi([erasureStatus([{ ...ORDER, credited }])])
    renderCard()
    openDialog()
    const summary = await screen.findByTestId('gdpr-erasure-blocked-summary')
    expect(summary.textContent!.includes('Preis auf 0 setzen')).toBe(shown)
  })

  it('names the site of a set elsewhere and switches to it before opening the set', async () => {
    mockApi([
      erasureStatus([
        tyreBlocker({ id: 's2', number: 'RS-2', href: '/workshop/tyre-storage/s2', siteId: 'branch', siteName: 'Filiale' }),
        tyreBlocker({ id: 's3', number: 'RS-3', href: '/workshop/tyre-storage/s3', siteId: 'closed', siteName: 'Lager Nord' }),
      ]),
    ])
    renderCard()
    openDialog()
    fireEvent.click(await screen.findByRole('button', { name: 'RS-2 · Filiale' }))
    // No membership at that site: named, not linked.
    expect(screen.getByText('RS-3 · Lager Nord').closest('a, button')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getByTestId('path').textContent).toBe('/customers/c1')
    await waitFor(() => expect(screen.getByTestId('path').textContent).toBe('/workshop/tyre-storage/s2'))
    expect(switchSite).toHaveBeenCalledWith('branch')
  })

  it('shows the refusal and the new list when a set was stored after the dialog opened', async () => {
    const set = { id: 's1', number: 'RS-1', href: '/workshop/tyre-storage/s1', siteId: 'main', siteName: 'Zentrale' }
    mockApi(
      [erasureStatus(), erasureStatus([tyreBlocker(set)])],
      [json({ code: 'CUSTOMER_ERASE_TYRE_SETS_STORED', count: 1, numbers: 'RS-1', tyreSets: [set] }, 409)],
    )
    renderCard()
    openDialog()
    await nameField()
    typeName('Anna Alpin')
    fireEvent.click(confirmButton())
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Reifensätze im Lager (1)'))
    await screen.findByTestId('gdpr-erasure-blocked-summary')
    expect(screen.getAllByRole('link', { name: 'RS-1' })).toHaveLength(1)
    expect(confirmButton().disabled).toBe(true)
  })

  it('blocks the erasure and offers a reload while the open items cannot be loaded', async () => {
    mockApi([json({}, 500), erasureStatus()])
    renderCard()
    openDialog()
    const reload = await screen.findByRole('button', { name: 'Erneut laden' })
    expect(confirmButton().disabled).toBe(true)
    expect(screen.getByTestId('disabled-reason').textContent).toBe('Offene Vorgänge müssen geladen sein')
    fireEvent.click(reload)
    await nameField()
  })

  describe('recorded erasure request (AUT-2819)', () => {
    const receivedOn = () => screen.getByLabelText<HTMLInputElement>(/Eingegangen am/)
    const scheduleButton = () => screen.getByTestId<HTMLButtonElement>('gdpr-erasure-request-confirm-btn')

    it('records the request with today as receipt day only after a second click', async () => {
      mockApi(
        [erasureStatus([ORDER]), erasureStatus([ORDER], { ...PENDING, state: 'PENDING_BLOCKED' })],
        [json(erasureStatus([ORDER], { ...PENDING, state: 'PENDING_BLOCKED' }))],
      )
      renderCard()
      openDialog()
      fireEvent.click(await screen.findByTestId('gdpr-erasure-request-btn'))
      expect(writes()).toEqual([])
      fireEvent.click(scheduleButton())
      const draft = await screen.findByTestId('gdpr-erasure-reply-draft')
      expect(draft.textContent).toContain('Offener Werkstattauftrag WA-7')
      expect(screen.getByTestId('gdpr-marketing-locked-badge')).toBeTruthy()
      expect(writes()).toEqual([
        ['/api/customers/c1/erase-request', expect.objectContaining({ body: JSON.stringify({ receivedOn: viennaToday() }) })],
      ])
    })

    it.each([
      ['an incomplete date', '05.12.2'],
      ['a day the calendar lacks', '31.11.2026'],
      ['a day before the GDPR', '01.01.2018'],
      ['a future day', '01.01.2099'],
      ['no date', ''],
    ])('sends nothing for %s and keeps the text', async (_name, text) => {
      renderCard('/customers/c1?action=customer.gdprRequestErasure')
      await screen.findByTestId('gdpr-request-confirm')
      fireEvent.change(receivedOn(), { target: { value: text } })
      fireEvent.blur(receivedOn())
      fireEvent.click(scheduleButton())
      fireEvent.submit(screen.getByTestId('gdpr-request-confirm'))
      expect(scheduleButton().disabled).toBe(true)
      expect(screen.getByTestId('disabled-reason').textContent).toBe('Gültiges Eingangsdatum eingeben')
      expect(receivedOn().value).toBe(text)
      expect(writes()).toEqual([])
    })

    it('keeps the erasure closed until the reply is marked as done, then hides the draft', async () => {
      const replied = erasureStatus([], { ...PENDING, state: 'READY_FOR_ERASURE', erasureResponseCompletedAt: '2026-12-02T12:00:00.000Z' })
      mockApi([erasureStatus([], { ...PENDING, state: 'PENDING_REPLY' }), replied], [json(replied)])
      renderCard()
      openDialog()
      expect((await screen.findByTestId('gdpr-erasure-state-badge')).textContent).toBe('Antwort offen')
      expect(confirmButton().disabled).toBe(true)
      expect(screen.getByTestId('disabled-reason').textContent).toBe('Zuerst die Antwort an den Kunden als beantwortet markieren')
      expect(screen.queryByTestId('gdpr-erasure-request-btn')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Als beantwortet markieren' }))
      expect((await screen.findByTestId('gdpr-ready-banner')).textContent).toContain('Löschung jetzt möglich')
      expect(screen.queryByTestId('gdpr-erasure-reply-draft')).toBeNull()
      // Still a person who confirms.
      expect(writes().map(([url]) => url)).toEqual(['/api/customers/c1/erasure-response-complete'])
      expect(confirmButton().disabled).toBe(true)
    })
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
