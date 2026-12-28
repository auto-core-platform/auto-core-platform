import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import { fetchWithAuth } from '@/api/client'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { PurchaseBillPayee } from './PurchaseBillPayee'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
let role: FixtureRole = 'ACCOUNTING'
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(role) }
})

const IBAN = 'AT611904300234573201'
const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
const change = (
  days: number,
  { field = 'iban', oldValue = 'AT48****************0000' as string | null, ...entry }: Record<string, unknown> = {},
) => ({
  action: oldValue === null ? 'CREATE' : 'UPDATE',
  actorName: null,
  actorEmail: 'anna@example.com',
  occurredAt: daysAgo(days),
  changes: [{ field, hasValues: true, oldValue, newValue: 'AT61************3201' }],
  confirmation: null,
  ...entry,
})

const writeText = vi.fn()
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })

function mockApi({ iban = IBAN as string | null, history = [] as unknown[], vendorStatus = 200, historyStatus = 200 } = {}) {
  vi.mocked(fetchWithAuth).mockImplementation((input) =>
    Promise.resolve(
      String(input).endsWith('/bank-history')
        ? json(historyStatus, history)
        : json(vendorStatus, { id: 'v-1', name: 'Teile GmbH', iban }),
    ),
  )
}

function renderPayee() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <PurchaseBillPayee vendorId="v-1" reference="ER-17" />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const warning = () => screen.queryByText(/telefonisch bestätigt\?/)
const historyLoaded = () =>
  waitFor(() => expect(vi.mocked(fetchWithAuth).mock.calls.some(([url]) => String(url).endsWith('/bank-history'))).toBe(true))

describe('PurchaseBillPayee (AUT-3703)', () => {
  beforeEach(async () => {
    role = 'ACCOUNTING'
    vi.clearAllMocks()
    Object.assign(navigator, { clipboard: { writeText } })
    await i18n.changeLanguage('de')
  })
  afterEach(cleanup)

  it('WHEN the vendor has an IBAN THEN recipient, IBAN in groups of four and reference can be copied', async () => {
    mockApi()
    renderPayee()

    expect(await screen.findByTestId('payee-iban')).toHaveTextContent('AT61 1904 3002 3457 3201')
    expect(screen.getByTestId('payee-recipient')).toHaveTextContent('Teile GmbH')
    expect(screen.getByTestId('payee-reference')).toHaveTextContent('ER-17')
    fireEvent.click(screen.getByRole('button', { name: 'IBAN kopieren' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('IBAN kopiert'))
    expect(writeText).toHaveBeenCalledWith(IBAN)
    expect(screen.getByRole('button', { name: 'Empfänger kopieren' })).toBeInTheDocument()
  })

  it('WHEN copying fails THEN an error is reported', async () => {
    mockApi()
    writeText.mockRejectedValueOnce(new Error('denied'))
    renderPayee()

    fireEvent.click(await screen.findByRole('button', { name: 'IBAN kopieren' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Kopieren nicht möglich'))
  })

  it('WHEN the IBAN was changed in the last 30 days THEN the warning names date and person', async () => {
    mockApi({ history: [change(29)] })
    renderPayee()

    expect(await screen.findByText(/telefonisch bestätigt\?/)).toHaveTextContent(
      /^IBAN geändert am \d{2}\.\d{2}\.\d{4} von anna@example\.com – telefonisch bestätigt\?$/,
    )
  })

  it('WHEN the history knows the name THEN the warning names the person, not the email', async () => {
    mockApi({ history: [change(2, { actorName: 'Anna Berger' })] })
    renderPayee()

    expect(await screen.findByText(/telefonisch bestätigt\?/)).toHaveTextContent(/von Anna Berger –/)
  })

  it('WHEN the IBAN was first entered recently THEN the warning says it was added', async () => {
    mockApi({ history: [change(1, { oldValue: null, actorEmail: null })] })
    renderPayee()

    expect(await screen.findByText(/telefonisch bestätigt\?/)).toHaveTextContent(/^IBAN hinterlegt am .+ von unbekannt/)
  })

  it.each([
    ['older than 30 days', [change(31)]],
    ['only the BIC', [change(1, { field: 'bic' })]],
  ])('WHEN the change is %s THEN there is no warning', async (_case, history) => {
    mockApi({ history })
    renderPayee()

    await screen.findByTestId('payee-iban')
    await historyLoaded()
    expect(warning()).not.toBeInTheDocument()
  })

  it('WHEN the history cannot be loaded THEN the dialog says changes cannot be checked', async () => {
    mockApi({ historyStatus: 500 })
    renderPayee()

    expect(await screen.findByText('IBAN-Änderungen nicht prüfbar')).toBeInTheDocument()
  })

  it('WHEN the vendor has no IBAN THEN it says so and links to the vendor file', async () => {
    mockApi({ iban: null })
    renderPayee()

    expect(await screen.findByText(/Keine IBAN hinterlegt/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Zur Lieferantenakte' })).toHaveAttribute('href', '/vendors/v-1')
    expect(screen.queryByRole('button', { name: 'IBAN kopieren' })).not.toBeInTheDocument()
    expect(warning()).not.toBeInTheDocument()
  })

  it('WHEN the member may not manage bank details THEN only the masked IBAN shows, without a copy button', async () => {
    role = 'SALES'
    mockApi({ iban: 'AT61************3201' })
    renderPayee()

    expect(await screen.findByTestId('payee-iban')).toHaveTextContent('AT61 **** **** **** 3201')
    expect(screen.queryByRole('button', { name: 'IBAN kopieren' })).not.toBeInTheDocument()
  })

  it('WHEN the vendor cannot be loaded THEN an error replaces the bank details', async () => {
    mockApi({ vendorStatus: 500 })
    renderPayee()

    expect(await screen.findByRole('alert')).toHaveTextContent('Bankdaten nicht geladen')
    expect(screen.queryByTestId('payee-iban')).not.toBeInTheDocument()
  })

  it('WHEN the language is English THEN the labels are English', async () => {
    await i18n.changeLanguage('en')
    await ensureNamespaceLoaded('finance')
    mockApi({ history: [change(2)] })
    renderPayee()

    expect(await screen.findByText(/confirmed by phone\?/)).toHaveTextContent(/^IBAN changed on/)
    expect(screen.getByRole('button', { name: 'Copy IBAN' })).toBeInTheDocument()
  })
})
