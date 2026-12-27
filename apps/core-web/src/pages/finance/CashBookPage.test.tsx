import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { formatCurrency } from '@/lib/format'
import deFinance from '../../../../../locales/de/finance.json'
import CashBookPage from './CashBookPage'

const toastError = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: toastError } }))
vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: 'site-1' } }) }))
let role: 'OWNER' | 'SALES' = 'OWNER'
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role) }))

const text = deFinance.cashBook

const entry = {
  id: 'mov-1',
  number: 4,
  createdAt: '2026-01-05T10:00:00.000Z',
  state: 'SIGNED',
  kind: 'TRANSIT',
  counterparty: 'SAFE',
  cash: '-3000.00',
  card: '0.00',
  reference: null,
  reason: null,
  isCorrection: false,
  corrected: false,
  correctable: true,
  hasReceipt: true,
  hasVoucher: false,
}

const germanBook = {
  usesRegister: true,
  country: 'DE',
  privateAllowed: true,
  smallExpenseLimit: 100,
  registers: [{ id: 'reg-1', name: 'Theke', testEnvironment: false, expectedCash: '500.00' }],
  registerId: 'reg-1',
  safeBalance: '200.00',
  entries: [entry],
  safeEntries: [],
  entriesNextCursor: null,
  safeEntriesNextCursor: null,
}

let book: object
let failures: Record<string, { status: number; code: string }>
let olderPages: Record<string, object>
const calls: { url: string; body: unknown }[] = []

function answer(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

beforeEach(() => {
  role = 'OWNER'
  book = germanBook
  failures = {}
  olderPages = {}
  calls.length = 0
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body
    calls.push({ url: String(url), body })
    const path = String(url).split('?')[0]
    const failure = Object.entries(failures).find(([suffix]) => path.endsWith(suffix))?.[1]
    if (failure) return answer({ code: failure.code, message: failure.code }, failure.status)
    const query = new URLSearchParams(String(url).split('?')[1])
    const cursor = query.get('entriesCursor') ?? query.get('safeCursor')
    if (path.endsWith('/cash-book')) return answer(cursor ? olderPages[cursor] : book)
    if (path.endsWith('/approvals')) return answer({ data: [], nextCursor: null })
    if (path.endsWith('/clearances/expense')) return answer({ approvalId: 'approval-1' })
    if (path.endsWith('/old-documents')) return answer({ earlier: null })
    if (path.endsWith('/zero-receipt')) {
      return answer({ id: 'mov-0', number: 9, total: '0.00', change: null, state: 'SIGNED', qrCodeData: 'QR' })
    }
    const booking =
      /\/(registers\/reg-1\/(transfers|expenses|other-income|private-movements|old-payments|old-payouts)|safe\/(counts|bank-deposits)|register-payments\/mov-1\/correct)$/
    if (booking.test(path)) return answer({ ids: ['mov-2'] })
    return answer({ code: 'NOT_FOUND', message: `No such route: ${path}` }, 404)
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

const button = (name: string) => screen.getByRole('button', { name })
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { exact: false }), { target: { value } })
const reasonLine = () => screen.getByTestId('disabled-reason')
const posted = (suffix: string) => calls.find((call) => call.url.endsWith(suffix))?.body

async function openAction(name: string) {
  fireEvent.click(await screen.findByRole('button', { name }))
}

describe('CashBookPage (AUT-4490)', () => {
  it('shows till, safe and the movements', async () => {
    show()
    expect(await screen.findByText(text.expectedCash)).toBeInTheDocument()
    expect(screen.getByText(`${text.kinds.TRANSIT} · ${text.places.SAFE}`)).toBeInTheDocument()
    expect(button(text.actions.oldPayment)).toBeInTheDocument()
    expect(button(text.actions.private)).toBeInTheDocument()
  })

  it('shows the empty state and the error state', async () => {
    book = { ...germanBook, entries: [] }
    show()
    expect(await screen.findByText(text.empty)).toBeInTheDocument()
    cleanup()
    failures = { '/cash-book': { status: 500, code: 'INTERNAL_ERROR' } }
    show()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it('offers old-system money and the zero receipt in Austria, no private money without a private owner', async () => {
    book = { ...germanBook, country: 'AT', privateAllowed: false }
    show()
    expect(await screen.findByRole('button', { name: text.actions.oldPayment })).toBeInTheDocument()
    expect(button(text.actions.zeroReceipt)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text.actions.private })).not.toBeInTheDocument()
  })

  it('offers no zero receipt in Germany', async () => {
    show()
    expect(await screen.findByRole('button', { name: text.actions.transfer })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text.actions.zeroReceipt })).not.toBeInTheDocument()
  })

  it('creates a zero receipt at once and opens it for printing (AUT-4499)', async () => {
    book = { ...germanBook, country: 'AT' }
    show()
    await openAction(text.actions.zeroReceipt)

    expect(await screen.findByRole('button', { name: deFinance.register.receipt.printThermal })).toBeInTheDocument()
    expect(posted('/registers/reg-1/zero-receipt')).toEqual({ idempotencyKey: expect.any(String) })
  })

  it('says why a zero receipt could not be created (AUT-4499)', async () => {
    book = { ...germanBook, country: 'AT' }
    failures = { '/zero-receipt': { status: 422, code: 'CASH_REGISTER_NOT_READY' } }
    show()
    await openAction(text.actions.zeroReceipt)

    await waitFor(() => expect(toastError).toHaveBeenCalled())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows a cashier no private money and no old-system payout', async () => {
    role = 'SALES'
    show()
    expect(await screen.findByRole('button', { name: text.actions.oldPayment })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text.actions.private })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text.actions.oldPayout })).not.toBeInTheDocument()
  })

  it('offers no deposit and says so for other money in (case 32)', async () => {
    show()
    expect(await screen.findByText(text.expectedCash)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Anzahlung/i })).not.toBeInTheDocument()
    fireEvent.click(button(text.actions.otherIncome))
    expect(screen.getByRole('button', { name: text.movement.noDepositLabel })).toBeInTheDocument()
  })

  it('refuses more than the till holds and moves money to the safe', async () => {
    show()
    await openAction(text.actions.transfer)
    type(text.amount, '600')
    expect(reasonLine()).toHaveTextContent(text.blockers.tillShort)
    type(text.amount, '300')
    type(text.movement.place.OUT, 'SAFE')
    fireEvent.click(button(text.movement.book))
    await waitFor(() =>
      expect(posted('/reg-1/transfers')).toMatchObject({ amount: '300.00', direction: 'OUT', counterparty: 'SAFE' }),
    )
  })

  it('asks for a second person above the expense limit and books only after that', async () => {
    role = 'SALES'
    show()
    await openAction(text.actions.expense)
    type(text.movement.purpose, 'Werkzeug')
    type(text.amount, '150')
    expect(reasonLine()).toHaveTextContent(text.blockers.voucher)
    const voucher = new File(['%PDF-1.4'], 'beleg.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByLabelText(text.movement.voucher, { exact: false }), { target: { files: [voucher] } })
    fireEvent.click(button(text.movement.book))
    expect(await screen.findByText(text.movement.secondPerson)).toBeInTheDocument()
    expect(posted('/reg-1/expenses')).toBeUndefined()
    fireEvent.click(button(text.movement.bookConfirmed))
    await waitFor(() => expect(posted('/reg-1/expenses')).toBeDefined())
    expect((posted('/reg-1/expenses') as FormData).get('approvalId')).toBe('approval-1')
    expect((posted('/reg-1/expenses') as FormData).get('voucher')).toBeInstanceOf(File)
  })

  it('loads older movements and older safe entries on request', async () => {
    const safeEntry = { id: 's-1', kind: 'COUNT', amount: '0.00', note: 'erste', userName: null, createdAt: entry.createdAt }
    book = { ...germanBook, entriesNextCursor: 'mov-1', safeEntries: [safeEntry], safeEntriesNextCursor: 's-1' }
    olderPages = {
      'mov-1': { ...germanBook, entries: [{ ...entry, id: 'mov-0', number: 3 }], entriesNextCursor: null },
      's-1': { ...germanBook, safeEntries: [{ ...safeEntry, id: 's-0', note: 'ältere' }] },
    }
    show()
    await screen.findByText(text.expectedCash)
    const more = () => screen.queryAllByRole('button', { name: text.loadMore })
    expect(more()).toHaveLength(2)
    fireEvent.click(more()[0])
    expect(await screen.findByText(/#3/)).toBeInTheDocument()
    await waitFor(() => expect(more()).toHaveLength(1))
    fireEvent.click(more()[0])
    expect(await screen.findByText(/ältere/)).toBeInTheDocument()
    await waitFor(() => expect(more()).toHaveLength(0))
  })

  it('needs a note when the counted safe differs', async () => {
    show()
    await openAction(text.actions.safeCount)
    type(text.safe.counted, '150')
    expect(reasonLine()).toHaveTextContent(text.blockers.note)
    type(text.safe.note, 'Zählfehler')
    fireEvent.click(button(text.safe.saveCount))
    await waitFor(() => expect(posted('/safe/counts')).toMatchObject({ counted: '150.00', note: 'Zählfehler' }))
  })

  it('takes an old invoice and asks to confirm a number that was already paid', async () => {
    failures = { '/old-payments': { status: 409, code: 'CASH_OLD_NUMBER_ALREADY_PAID' } }
    show()
    await openAction(text.actions.oldPayment)
    expect(reasonLine()).toHaveTextContent(text.blockers.customer)
    type(text.old.customer, 'Erika Beispiel')
    type(text.old.number, 'ALT-77')
    type(text.old.date, '01.03.2024')
    type(text.amount, '250')
    fireEvent.click(button(text.old.take.replace('{{amount}}', formatCurrency(250))))
    expect(await screen.findByText(text.old.alreadyPaid)).toBeInTheDocument()
    expect(reasonLine()).toHaveTextContent(text.blockers.confirmPaid)
  })

  it('corrects an entry with a reason', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: text.entry.correct }))
    type(deFinance.settlement.transfer.reason, 'Irrtum')
    fireEvent.click(button(deFinance.settlement.transfer.reverseSubmit))
    await waitFor(() => expect(posted('/register-payments/mov-1/correct')).toMatchObject({ reason: 'Irrtum' }))
  })

  it('says that a site without an ACP register has no cash book', async () => {
    book = { ...germanBook, usesRegister: false, registers: [], registerId: null }
    show()
    expect(await screen.findByText(text.noAcpRegister)).toBeInTheDocument()
  })
})
