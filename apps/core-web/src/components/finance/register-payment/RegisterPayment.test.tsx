import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { useInvoiceSettlement } from '@/api/useInvoiceSettlement'
import { InvoiceSettlementActions } from '@/components/finance/InvoiceSettlementActions'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import deFinance from '../../../../../../locales/de/finance.json'
import { InvoiceRegisterReceipts } from './InvoiceRegisterReceipts'
import { RegisterPaymentButton } from './RegisterPaymentButton'
import { useRegisterInvoice } from './use-register-invoice'
import { RegisterPaymentsCard } from './RegisterPaymentsCard'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/lib/open-document', () => ({
  openDocumentInNewTab: vi.fn(async (load: () => Promise<Blob>) => void (await load())),
}))
let role: 'OWNER' | 'SALES' = 'OWNER'
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role) }))

const text = deFinance.register

const options = {
  registers: [{ id: 'reg-1', name: 'Theke', testEnvironment: true, tseDown: false }],
  customerName: 'Erika Musterfrau',
  customerEmail: null,
  invoices: [{ id: 'inv-1', number: 'RE-1', date: '2026-01-05', outstanding: '119.00', cashPaid: '0.00' }],
}

const payment = {
  id: 'mov-1',
  number: 7,
  registerName: 'Theke',
  state: 'SIGNED',
  createdAt: '2026-01-05T10:00:00.000Z',
  invoices: [{ invoiceId: 'inv-1', invoiceNumber: 'RE-1', amount: '119.00' }],
  total: '119.00',
  cash: '119.00',
  card: '0.00',
  change: '31.00',
  qrCodeData: 'QR',
  testEnvironment: true,
  isCorrection: false,
  corrected: false,
  receiptOffered: false,
  printed: false,
}

let server: { options: object; opened: object; entries: object[]; paid: object }
const calls: { url: string; body: unknown }[] = []
let settlement: {
  rksvMode: string
  outstanding: string
  siteTimezone: string
  payment: null
  usesCashRegister?: boolean
  fiscalisationBlocker?: string
}

beforeEach(() => {
  calls.length = 0
  role = 'OWNER'
  settlement = { rksvMode: 'REQUIRED_ACP_TSE', outstanding: '119.00', siteTimezone: 'Europe/Berlin', payment: null }
  server = { options, opened: { id: 'mov-1', number: 7, tseAvailable: true }, entries: [], paid: payment }
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const path = String(url)
    calls.push({ url: path, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (path.endsWith('/settlement')) return new Response(JSON.stringify(settlement), { status: 200 })
    if (path.endsWith('/pay')) settlement = { ...settlement, outstanding: '0.00' }
    const answer = path.includes('/options')
      ? server.options
      : path.includes('/registers/')
        ? server.opened
        : path.includes('?invoiceId')
          ? {
              data: server.entries,
              usesRegister: true,
              outstanding: settlement.outstanding,
              siteTimezone: 'Europe/Berlin',
              customerEmail: 'erika@example.com',
            }
          : server.paid
    return new Response(JSON.stringify(answer), { status: 200 })
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function renderUi(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

async function openDialog() {
  renderUi(<RegisterPaymentButton siteId="site-1" invoiceId="inv-1" access={accessForRole('OWNER')} />)
  fireEvent.click(await screen.findByRole('button', { name: text.take }))
  return screen.findByRole('button', { name: text.pay })
}

const sent = (part: string) => calls.filter((call) => call.url.includes(part))

describe('Kassieren dialog (AUT-4489)', () => {
  it('books cash with change and finishes only after the receipt was printed', async () => {
    const pay = await openDialog()
    await waitFor(() => expect(pay).toBeEnabled())
    fireEvent.change(screen.getByLabelText(text.cashGiven), { target: { value: '150' } })
    expect(screen.getByText(/Rückgeld.*31,00/)).toBeInTheDocument()
    fireEvent.click(pay)

    const done = await screen.findByRole('button', { name: text.receipt.done })
    expect(sent('/mov-1/pay')[0]!.body).toEqual({
      lines: [{ invoiceId: 'inv-1', amount: '119.00' }],
      cashAmount: '119.00',
      cardAmount: '0.00',
      cashGiven: '150.00',
    })
    expect(done).toBeDisabled()
    expect(done).toHaveAccessibleDescription(text.disabled.receipt)
    expect(screen.getByRole('button', { name: text.receipt.notTaken })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: text.receipt.printThermal }))

    await waitFor(() => expect(done).toBeEnabled())
    expect(sent('/receipt/print')[0]!.body).toEqual({ format: 'THERMAL' })
    fireEvent.click(done)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(sent('/cancel')).toHaveLength(0)
  })

  it('cancels the started transaction when the dialog is closed without payment', async () => {
    const pay = await openDialog()
    await waitFor(() => expect(pay).toBeEnabled())

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })

    await waitFor(() => expect(sent('/mov-1/cancel')).toHaveLength(1))
    expect(sent('/pay')).toHaveLength(0)
  })

  it('says why "Bezahlt" is disabled and that the TSE is down', async () => {
    server.opened = { id: 'mov-1', number: 7, tseAvailable: false }
    const pay = await openDialog()
    expect(await screen.findByText(text.tseDown)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('checkbox', { name: /RE-1/ }))

    expect(pay).toBeDisabled()
    expect(pay).toHaveAccessibleDescription(text.disabled.invoice)
  })

  it('cancels the started transaction after 15 minutes without input', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const pay = await openDialog()
      await waitFor(() => expect(pay).toBeEnabled())

      await vi.advanceTimersByTimeAsync(15 * 60_000)

      await waitFor(() => expect(sent('/mov-1/cancel')).toHaveLength(1))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('finishes without a receipt only after the printer is reported broken with a reason', async () => {
    const pay = await openDialog()
    await waitFor(() => expect(pay).toBeEnabled())
    fireEvent.click(pay)

    fireEvent.click(await screen.findByRole('button', { name: text.receipt.printerBroken }))
    const report = screen.getByRole('button', { name: text.receipt.reportPrinter })
    expect(report).toBeDisabled()
    fireEvent.change(screen.getByLabelText(text.receipt.printerReason), { target: { value: 'Papierstau' } })
    fireEvent.click(report)

    await waitFor(() => expect(screen.getByRole('button', { name: text.receipt.done })).toBeEnabled())
    expect(sent('/receipt/offer')[0]!.body).toEqual({ kind: 'PRINTER_BROKEN', reason: 'Papierstau' })
  })

  it('shows an empty state without a register', async () => {
    server.options = { ...options, registers: [] }
    renderUi(<RegisterPaymentButton siteId="site-1" invoiceId="inv-1" access={accessForRole('OWNER')} />)

    fireEvent.click(await screen.findByRole('button', { name: text.take }))

    expect(await screen.findByText(text.noRegister)).toBeInTheDocument()
    expect(sent('/registers/')).toHaveLength(0)
  })
})

/** The invoice page: the header actions and the receipts card, the status following the open balance. */
function InvoicePage() {
  const access = accessForRole(role)
  const data = useInvoiceSettlement('inv-1').data
  const open = useRegisterInvoice('site-1', 'inv-1', access, data).outstanding
  return (
    <>
      <InvoiceSettlementActions
        invoiceId="inv-1"
        invoiceStatus={open === '0.00' ? 'PAID' : 'ISSUED'}
        access={access}
        siteId="site-1"
      />
      <InvoiceRegisterReceipts settlement={data} siteId="site-1" invoiceId="inv-1" />
    </>
  )
}

describe('receipt step without a TSE signature', () => {
  it('shows a German payment only the TSE text', async () => {
    server.paid = { ...payment, country: 'DE', state: 'UNSIGNED_TSE_FAILURE', signatureFailed: true }
    const pay = await openDialog()
    await waitFor(() => expect(pay).toBeEnabled())
    fireEvent.click(pay)

    expect(await screen.findByText(text.receipt.unsigned)).toBeInTheDocument()
    expect(screen.queryByText(text.receipt.atFailed)).not.toBeInTheDocument()
  })
})

describe('invoice page at the register (AUT-4489)', () => {
  it.each(['OWNER', 'SALES'] as const)('keeps the receipt step open after a full payment (%s)', async (name) => {
    role = name
    server.entries = [payment]
    renderUi(<InvoicePage />)

    fireEvent.click(await screen.findByRole('button', { name: text.take }))
    const pay = await screen.findByRole('button', { name: text.pay })
    await waitFor(() => expect(pay).toBeEnabled())
    fireEvent.click(pay)

    await screen.findByRole('button', { name: text.receipt.done })
    await waitFor(() => expect(screen.queryByRole('button', { name: text.take, hidden: true })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: text.receipt.printThermal })).toBeEnabled()
    expect(screen.getByRole('button', { name: text.receipt.done })).toBeInTheDocument()
  })

  it('shows sales the button and the receipts without reading the settlement', async () => {
    role = 'SALES'
    server.entries = [payment]
    renderUi(<InvoicePage />)

    expect(await screen.findByRole('button', { name: text.take })).toBeInTheDocument()
    expect(await screen.findByText(text.list.title)).toBeInTheDocument()
    expect(sent('/settlement')).toHaveLength(0)
  })
})

describe('Austrian register on the invoice page (AUT-4499)', () => {
  const austrian = { rksvMode: 'REQUIRED_ACP_RKSV', usesCashRegister: true }

  it('takes the money in the register dialog and says that it is signed later', async () => {
    settlement = { ...settlement, ...austrian }
    server.options = { ...options, registers: [{ ...options.registers[0], country: 'AT', tseDown: true }] }
    server.paid = { ...payment, country: 'AT', state: 'UNSIGNED_REPLAY_PENDING', signatureFailed: true }
    renderUi(<InvoicePage />)

    fireEvent.click(await screen.findByRole('button', { name: text.take }))
    expect(await screen.findByText(text.atDown)).toBeInTheDocument()
    expect(screen.queryByText(text.tseDown)).not.toBeInTheDocument()
    const pay = screen.getByRole('button', { name: text.pay })
    await waitFor(() => expect(pay).toBeEnabled())
    fireEvent.click(pay)

    expect(await screen.findByText(text.receipt.atFailed)).toBeInTheDocument()
  })

  it('lists a receipt that waits to be signed', async () => {
    settlement = { ...settlement, ...austrian }
    server.entries = [{ ...payment, state: 'UNSIGNED_REPLAY_PENDING' }]
    renderUi(<InvoicePage />)

    expect(await screen.findByText(new RegExp(text.list.waiting))).toBeInTheDocument()
  })

  it('offers no register dialog while the register cannot take money', async () => {
    settlement = { ...settlement, ...austrian, fiscalisationBlocker: 'ACP_REGISTER_NOT_READY' }
    renderUi(<InvoicePage />)

    await waitFor(() => expect(sent('/settlement').length).toBeGreaterThan(0))
    expect(await screen.findByText(/Startbeleg der Kasse ist nicht bestätigt/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text.take })).not.toBeInTheDocument()
  })
})

/** What Cmd+K offers for the invoice. */
function Palette() {
  const items = useCurrentRecordActions({ entity: 'invoice', id: 'inv-1' })
  return (
    <ul aria-label="palette">
      {items.map((item) => (
        <li key={item.id}>
          <button type="button" onClick={() => item.onSelect()}>{`cmd:${item.label}`}</button>
        </li>
      ))}
    </ul>
  )
}

describe('register receipts of an invoice (AUT-4489)', () => {
  it('offers reprint and correction in Cmd+K', async () => {
    server.entries = [payment]
    renderUi(
      <>
        <RegisterPaymentsCard siteId="site-1" invoiceId="inv-1" />
        <Palette />
      </>,
    )

    fireEvent.click(await screen.findByRole('button', { name: `cmd:${text.receipt.printThermal}` }))
    await waitFor(() => expect(sent('/mov-1/receipt/print')).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: `cmd:${text.correct}` }))

    expect(await screen.findByRole('button', { name: text.confirmCorrect })).toBeInTheDocument()
  })

  it('leaves the choice to the rows while two entries could be corrected', async () => {
    server.entries = [payment, { ...payment, id: 'mov-0', number: 6 }]
    renderUi(
      <>
        <RegisterPaymentsCard siteId="site-1" invoiceId="inv-1" />
        <Palette />
      </>,
    )

    expect(await screen.findByRole('button', { name: `cmd:${text.receipt.printThermal}` })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: `cmd:${text.correct}` })).not.toBeInTheDocument()
  })

  it('corrects an entry only with a reason', async () => {
    server.entries = [payment]
    server.paid = { ...payment, id: 'mov-2', number: 8, isCorrection: true }
    renderUi(<RegisterPaymentsCard siteId="site-1" invoiceId="inv-1" />)

    fireEvent.click(await screen.findByRole('button', { name: text.correct }))
    const book = screen.getByRole('button', { name: text.confirmCorrect })
    expect(book).toBeDisabled()
    fireEvent.change(screen.getByLabelText(text.reason), { target: { value: 'Falscher Betrag' } })
    fireEvent.click(book)

    expect(await screen.findByRole('button', { name: text.receipt.done })).toBeDisabled()
    expect(sent('/mov-1/correct')[0]!.body).toMatchObject({ reason: 'Falscher Betrag' })
  })

  it('offers no second correction', async () => {
    server.entries = [{ ...payment, corrected: true }]
    renderUi(<RegisterPaymentsCard siteId="site-1" invoiceId="inv-1" />)

    expect(await screen.findByText(new RegExp(text.list.corrected))).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text.correct })).not.toBeInTheDocument()
  })
})
