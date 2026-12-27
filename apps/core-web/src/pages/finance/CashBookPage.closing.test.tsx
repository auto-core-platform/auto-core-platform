import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { formatCurrency } from '@/lib/format'
import deFinance from '../../../../../locales/de/finance.json'
import CashBookPage from './CashBookPage'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: 'site-1' } }) }))
let role: 'OWNER' | 'SALES' = 'OWNER'
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role) }))

const text = deFinance.closing
const actions = deFinance.cashBook.actions

const entry = {
  id: 'mov-1',
  number: 7,
  createdAt: '2026-01-05T10:00:00.000Z',
  state: 'SIGNED',
  kind: 'INVOICE_PAYMENT',
  counterparty: null,
  cash: '500.00',
  card: '0.00',
  reference: 'R-1',
  reason: null,
  isCorrection: false,
  corrected: false,
  correctable: true,
  methodCorrectable: true,
  hasReceipt: true,
  hasVoucher: false,
}

const book = {
  usesRegister: true,
  country: 'DE',
  privateAllowed: true,
  smallExpenseLimit: 100,
  registers: [{ id: 'reg-1', name: 'Theke', testEnvironment: false, expectedCash: '200.00' }],
  registerId: 'reg-1',
  safeBalance: '0.00',
  entries: [entry],
  safeEntries: [],
  entriesNextCursor: null,
  safeEntriesNextCursor: null,
}

const report = {
  periodStart: '2026-01-05T00:00:00.000Z',
  openingCash: '0.00',
  expectedCash: '200.00',
  terminalExpected: '500.00',
  totals: {
    cash: '200.00',
    card: '500.00',
    businessCases: [{ businessCase: 'FORDERUNGSAUFLOESUNG', amount: '700.00' }],
    users: [{ userId: 'u1', name: 'Erika', cash: '200.00', card: '500.00' }],
    unsignedCount: 2,
    movementCount: 3,
    cancelledCount: 0,
  },
  openPayments: [] as object[],
  countingBy: null,
  openDayBefore: null as string | null,
  differenceLimit: 20,
  decidesAlone: true,
}

const closing = {
  id: 'closing-1',
  number: 3,
  periodEnd: '2026-01-05T18:00:00.000Z',
  expectedCash: '200.00',
  countedCash: '150.00',
  difference: '-50.00',
  differenceNote: 'Wechselgeld',
  userName: 'Erika',
  secondPerson: 'OPEN',
  terminalDifference: '-20.00',
  terminalOpen: true,
}

let currentReport: typeof report
let closings: object[]
let closingStatus: number
let olderClosings: object[]
let needsAml: boolean
const calls: { url: string; method: string; body: unknown }[] = []

const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

beforeEach(() => {
  currentReport = report
  closings = []
  closingStatus = 201
  olderClosings = []
  needsAml = false
  role = 'OWNER'
  calls.length = 0
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const path = String(url).split('?')[0]
    const method = init?.method ?? 'GET'
    calls.push({ url: path, method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined })
    if (path.endsWith('/cash-book')) return answer(book)
    if (path.endsWith('/approvals')) return answer({ data: [], nextCursor: null })
    if (path.endsWith('/report') || path.endsWith('/count')) return answer(currentReport)
    if (path.endsWith('/count/cancel') || path.endsWith('/cancel')) return new Response(null, { status: 204 })
    if (path.endsWith('/closings') && method === 'GET') {
      if (String(url).includes('cursor=')) return answer({ data: olderClosings, nextCursor: null })
      return answer({ data: closings, nextCursor: olderClosings.length ? 'closing-1' : null })
    }
    if (path.endsWith('/closings')) {
      return closingStatus === 201
        ? answer(closing, 201)
        : answer({ code: 'REGISTER_CLOSING_CHANGED', message: 'changed' }, closingStatus)
    }
    if (path.endsWith('/terminal-explanation')) return answer({})
    if (path.endsWith('/payment-method')) {
      const confirmed = (JSON.parse(String(init?.body)) as { amlConfirmed?: boolean }).amlConfirmed
      return needsAml && !confirmed
        ? answer({ code: 'CASH_AML_CONFIRMATION_REQUIRED', message: 'aml' }, 422)
        : answer({ ids: ['mov-2'] })
    }
    return answer({ message: path }, 404)
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CashBookPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }))
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { exact: false }), { target: { value } })
const reasonLine = () => screen.getByTestId('disabled-reason')
const posted = (suffix: string) => calls.find((call) => call.method === 'POST' && call.url.endsWith(suffix))

describe('Cash closing (AUT-4491)', () => {
  it('asks for notes on a count and a terminal difference and sends both', async () => {
    role = 'SALES'
    currentReport = { ...report, decidesAlone: false }
    show()
    await press(actions.closing)
    await screen.findByText(text.expected)
    expect(reasonLine()).toHaveTextContent(text.blockers.counted)
    type(text.counted, '150')
    expect(reasonLine()).toHaveTextContent(text.blockers.note)
    expect(screen.getByText(text.secondPersonNeeded)).toBeInTheDocument()
    type(text.note, 'Wechselgeld')
    expect(reasonLine()).toHaveTextContent(text.blockers.terminal)
    type(text.terminal, '480')
    expect(reasonLine()).toHaveTextContent(text.blockers.terminalNote)
    type(text.terminalNote, 'Beleg fehlt')
    await press(text.submit)
    expect(await screen.findByText(text.done.replace('{{number}}', '3'))).toBeInTheDocument()
    expect(screen.getByText(text.secondPersonOpen)).toBeInTheDocument()
    expect(posted('/reg-1/closings')?.body).toMatchObject({
      expected: '200.00',
      counted: '150.00',
      note: 'Wechselgeld',
      terminalTotal: '480.00',
      terminalNote: 'Beleg fehlt',
    })
    expect(posted('/count/cancel')).toBeUndefined()
  })

  it('announces no second person to someone who decides alone', async () => {
    show()
    await press(actions.closing)
    await screen.findByText(text.expected)
    type(text.counted, '150')
    expect(reasonLine()).toHaveTextContent(text.blockers.note)
    expect(screen.queryByText(text.secondPersonNeeded)).not.toBeInTheDocument()
  })

  it('empties the count when the till changed, so it is counted again', async () => {
    currentReport = { ...report, terminalExpected: '0.00' }
    closingStatus = 409
    show()
    await press(actions.closing)
    await screen.findByText(text.expected)
    type(text.counted, '200')
    await press(text.submit)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    await waitFor(() => expect(reasonLine()).toHaveTextContent(text.blockers.counted))
    expect(screen.getByLabelText(text.counted, { exact: false })).toHaveValue('')
  })

  it('loads older closings on request', async () => {
    closings = [closing]
    olderClosings = [{ ...closing, id: 'closing-0', number: 2 }]
    show()
    await press(deFinance.cashBook.loadMore)
    expect(await screen.findByText(text.number.replace('{{number}}', '2'))).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deFinance.cashBook.loadMore })).not.toBeInTheDocument()
  })

  it('asks for the money laundering confirmation and sends it', async () => {
    needsAml = true
    show()
    await press(text.method.action)
    type(text.method.reason, 'War bar')
    await press(text.method.submit)
    fireEvent.click(await screen.findByRole('checkbox', { name: deFinance.register.amlConfirm }))
    await press(text.method.submit)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(calls.filter((call) => call.url.endsWith('/payment-method')).at(-1)?.body).toMatchObject({ amlConfirmed: true })
  })

  it('adds up notes and coins and frees the register when the count is left', async () => {
    currentReport = { ...report, terminalExpected: '0.00' }
    show()
    await press(actions.closing)
    await press(text.byPiece)
    const count = (euros: number, pieces: string) =>
      fireEvent.change(screen.getByLabelText(formatCurrency(euros).replace(/\s/g, ' ')), { target: { value: pieces } })
    count(100, '1')
    count(50, '2')
    await press(text.submit)
    await waitFor(() => expect(posted('/reg-1/closings')?.body).toMatchObject({ counted: '200.00' }))

    cleanup()
    calls.length = 0
    show()
    await press(actions.closing)
    await screen.findByText(text.expected)
    await press('Schließen')
    await waitFor(() => expect(posted('/count/cancel')).toBeDefined())
  })

  it('cancels an own unfinished payment and keeps the typed count', async () => {
    currentReport = {
      ...report,
      terminalExpected: '0.00',
      openPayments: [{ id: 'draft-1', number: 9, own: true, userName: 'Erika', waiting: false }],
    }
    show()
    await press(actions.closing)
    await screen.findByText(text.expected)
    type(text.counted, '200')
    expect(reasonLine()).toHaveTextContent(text.blockers.open)
    currentReport = { ...report, terminalExpected: '0.00' }
    await press(text.cancelPayment)
    await waitFor(() => expect(posted('/register-payments/draft-1/cancel')).toBeDefined())
    await waitFor(() => expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument())
    expect((screen.getByLabelText(text.counted, { exact: false }) as HTMLInputElement).value).toMatch(/^200/)
    await press(text.submit)
    await waitFor(() => expect(posted('/reg-1/closings')?.body).toMatchObject({ counted: '200.00' }))
  })

  it('shows the intermediate report with the unsigned movements', async () => {
    show()
    await press(actions.report)
    expect(await screen.findByText(text.unsigned)).toBeInTheDocument()
    expect(screen.getByText(text.cases.FORDERUNGSAUFLOESUNG)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: text.printReport })).toBeInTheDocument()
    expect(posted('/count')).toBeUndefined()
  })

  it('names the open day before and lists a closing with its open points', async () => {
    currentReport = { ...report, openDayBefore: '2026-01-04' }
    closings = [closing]
    show()
    expect(await screen.findByText(/noch nicht abgeschlossen/)).toBeInTheDocument()
    expect(await screen.findByText(text.secondPersonOpen)).toBeInTheDocument()
    await press(text.explain)
    expect(reasonLine()).toHaveTextContent(text.blockers.explanation)
    type(text.explanation, 'Terminal lief weiter')
    await press(text.explainSubmit)
    await waitFor(() =>
      expect(posted('/closing-1/terminal-explanation')?.body).toEqual({ note: 'Terminal lief weiter' }),
    )
  })

  it('corrects the payment kind with a reason', async () => {
    show()
    await press(text.method.action)
    expect(reasonLine()).toHaveTextContent(text.blockers.reason)
    type(text.method.reason, 'War Karte')
    await press(text.method.submit)
    await waitFor(() =>
      expect(posted('/movements/mov-1/payment-method')?.body).toMatchObject({ kind: 'CARD', reason: 'War Karte' }),
    )
  })
})
