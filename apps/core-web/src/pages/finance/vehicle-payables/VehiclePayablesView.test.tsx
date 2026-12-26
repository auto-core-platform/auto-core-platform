import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { registerGermanUiForTests } from '@/test/german-ui'
import { VehiclePayablesView } from './VehiclePayablesView'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({ role: 'ACCOUNTING', fetch: vi.fn() }))
vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetch }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as 'ACCOUNTING') }))

const row = {
    id: 'p1',
    purchase_number: 'VP-1',
    seller_name: 'Erika Muster',
    seller_type: 'CUSTOMER',
    amount: '1000.00',
    paid_amount: '0.00',
    open_amount: '1000.00',
    seller_open_amount: '1000.00',
    refund_amount: '0.00',
    due_date: '2031-01-01',
    status: 'OPEN',
    is_overdue: false,
    sale_number: null,
    has_contract: false,
}
const detail = {
    ...row,
    payments: [] as Record<string, unknown>[],
    offset_invoices: [{ id: 'inv-1', invoice_number: 'RE-7', outstanding: '300.00' }],
    methods: ['BANK_TRANSFER', 'CASH', 'OFFSET'],
    contract: null,
    bill: null as Record<string, unknown> | null,
    can_enter_bill: false,
    included_vat: null as string | null,
}
const page = (data: unknown[]) => ({
    data,
    meta: { total: data.length, page: 1, pageSize: 10, pageCount: 1 },
    summary: { open_amount: '1000.00', open_count: data.length, overdue_amount: '0.00' },
})
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function serve(list: unknown, record: unknown = detail) {
    mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
        if (init?.method === 'POST') return json(record)
        return url.startsWith('/api/vehicle-purchase-payables?') ? json(list) : json(record)
    })
}

function renderView(search = '?type=vehicle') {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
        <QueryClientProvider client={client}>
            <MemoryRouter initialEntries={[`/finance/payables${search}`]}>
                <VehiclePayablesView />
            </MemoryRouter>
        </QueryClientProvider>,
    )
}

const posted = () => mocks.fetch.mock.calls.filter(([, init]) => init?.method === 'POST')
const open = () => renderView('?type=vehicle&payable=p1')
const startPayment = async () => fireEvent.click(await screen.findByRole('button', { name: 'Zahlung erfassen' }))

beforeEach(() => {
    mocks.role = 'ACCOUNTING'
    serve(page([row]))
})
afterEach(() => {
    cleanup()
    mocks.fetch.mockReset()
})

describe('vehicle purchase payables (AUT-4417)', () => {
    const loan = {
        recorded: true, bank: 'Testbank', contract_number: 'K-1', valid_until: null, amount: '9000.00',
        customer_share: '6000.00', customer_owes: '0.00', bank_paid_on: null, papers_received_on: null,
    }
    const financed = { ...detail, amount: '15000.00', open_amount: '15000.00', seller_open_amount: '6000.00', offset_invoices: [], open_loan: loan }

    it('splits the debt between bank and seller (AUT-4601)', async () => {
        serve(page([row]), financed)
        open()
        const section = await screen.findByRole('region', { name: 'Offene Finanzierung' })
        expect(section).toHaveTextContent(/An die Bank€\s*9\.000,00/)
        expect(section).toHaveTextContent(/Anteil Kunde€\s*6\.000,00/)
        expect(section).not.toHaveTextContent('Kunde schuldet')
    })

    it('shows what the seller owes when the loan is higher than the value (AUT-4601)', async () => {
        const higher = { ...loan, amount: '11000.00', customer_share: '0.00', customer_owes: '2000.00' }
        serve(page([row]), { ...financed, amount: '9000.00', seller_open_amount: '0.00', methods: [], open_loan: higher })
        open()
        const section = await screen.findByRole('region', { name: 'Offene Finanzierung' })
        expect(section).toHaveTextContent(/Kunde schuldet€\s*2\.000,00/)
        expect(screen.queryByRole('button', { name: 'Zahlung erfassen' })).toBeNull()
    })

    it('refuses a payout above the own part of the seller (AUT-4601)', async () => {
        serve(page([row]), financed)
        open()
        await startPayment()
        expect(screen.getByLabelText('Betrag (€)')).toHaveValue('6.000,00')
        fireEvent.change(screen.getByLabelText('Betrag (€)'), { target: { value: '6000,01' } })
        expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled()
        expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Betrag ist höher als offen')
    })

    it('records the payment to the bank with its date (AUT-4601)', async () => {
        serve(page([row]), financed)
        open()
        fireEvent.click(await screen.findByRole('button', { name: 'Bankzahlung erfassen' }))
        fireEvent.click(screen.getByRole('button', { name: 'Als bezahlt erfassen' }))
        await waitFor(() => expect(posted()).toHaveLength(1))
        expect(posted()[0][0]).toBe('/api/vehicle-purchase-payables/p1/loan/payment')
        expect(JSON.parse(posted()[0][1].body).paidAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    })

    it('offers no bank payment for a loan only declared by the seller (AUT-4601)', async () => {
        serve(page([row]), { ...financed, open_loan: { ...loan, recorded: false, contract_number: null } })
        open()
        expect(await screen.findByText('Laut Verkäufer, noch nicht erfasst')).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Bankzahlung erfassen' })).toBeNull()
    })

    it('shows no financing for a car without a loan', async () => {
        serve(page([row]), { ...detail, open_loan: null })
        open()
        await screen.findByRole('button', { name: 'Zahlung erfassen' })
        expect(screen.queryByRole('region', { name: 'Offene Finanzierung' })).toBeNull()
    })

    it('lists seller, number, amount, state and the open total', async () => {
        renderView()
        expect(await screen.findByRole('link', { name: /Erika Muster.*VP-1.*1\.000,00.*Offen/ })).toBeInTheDocument()
        expect(screen.getByTestId('vehicle-payables-summary')).toHaveTextContent(/Offen.*1\.000,00.*\(1\)/)
    })

    it('says so when nothing is open', async () => {
        serve(page([]))
        renderView()
        expect(await screen.findByText('Keine offenen Fahrzeugankäufe')).toBeInTheDocument()
    })

    it('shows the server error', async () => {
        mocks.fetch.mockResolvedValue(json({ message: 'kaputt' }, 500))
        renderView()
        expect(await screen.findByRole('alert')).toBeInTheDocument()
    })

    it('names a trade-in as settled with its sale', async () => {
        serve(page([{ ...row, status: 'SETTLED_BY_SALE', open_amount: '0.00', sale_number: 'VS-9' }]))
        renderView()
        expect(await screen.findByText(/Verrechnet mit Verkauf VS-9/)).toBeInTheDocument()
    })

    it('sends a bank transfer over the open amount', async () => {
        open()
        await startPayment()
        fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
        await waitFor(() => expect(posted()).toHaveLength(1))
        expect(JSON.parse(posted()[0][1].body)).toMatchObject({ method: 'BANK_TRANSFER', amount: 1000 })
    })

    it('asks for the receipt number before a cash payment is saved', async () => {
        open()
        await startPayment()
        fireEvent.change(screen.getByLabelText('Zahlungsart'), { target: { value: 'CASH' } })
        expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled()
        expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Belegnummer eingeben')
        fireEvent.change(screen.getByLabelText('Belegnummer'), { target: { value: 'B-1' } })
        expect(screen.getByRole('button', { name: 'Speichern' })).toBeEnabled()
    })

    it('takes the invoice amount for an offset and refuses more than it owes', async () => {
        open()
        await startPayment()
        fireEvent.change(screen.getByLabelText('Zahlungsart'), { target: { value: 'OFFSET' } })
        fireEvent.change(screen.getByLabelText('Offene Rechnung'), { target: { value: 'inv-1' } })
        expect(screen.getByLabelText('Betrag (€)')).toHaveValue('300,00')
        fireEvent.change(screen.getByLabelText('Betrag (€)'), { target: { value: '301' } })
        expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Betrag ist höher als offen')
    })

    it('cancels a payment only with a reason', async () => {
        const payment = {
            id: 'pay-1', paid_at: '2026-01-05', method: 'BANK_TRANSFER', amount: '100.00',
            receipt_number: null, invoice_number: null, note: null, cancelled: false, cancel_reason: null,
        }
        serve(page([row]), { ...detail, payments: [payment] })
        open()
        fireEvent.click(await screen.findByRole('button', { name: 'Zahlung stornieren' }))
        expect(screen.getByRole('button', { name: 'Stornieren' })).toBeDisabled()
        fireEvent.change(screen.getByLabelText('Stornogrund'), { target: { value: 'Irrtum' } })
        fireEvent.click(screen.getByRole('button', { name: 'Stornieren' }))
        await waitFor(() => expect(posted()).toHaveLength(1))
        expect(posted()[0][0]).toBe('/api/vehicle-purchase-payables/p1/payments/pay-1/cancel')
    })

    it('shows the amount to get back after a cancelled purchase', async () => {
        serve(page([row]), { ...detail, status: 'REFUND_DUE', open_amount: '0.00', refund_amount: '250.00', methods: [] })
        open()
        expect(await screen.findByText('Zurückzubekommen')).toBeInTheDocument()
        expect(screen.getByText(/250,00/)).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Zahlung erfassen' })).not.toBeInTheDocument()
    })

    it('offers sales the contract upload but no payment', async () => {
        mocks.role = 'SALES'
        open()
        expect(await screen.findByRole('button', { name: 'Vertrag hochladen' })).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Zahlung erfassen' })).not.toBeInTheDocument()
    })

    it('opens the signed contract of a purchase that has one', async () => {
        const createObjectURL = vi.fn(() => 'blob:contract')
        vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }))
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
        serve(page([row]), { ...detail, has_contract: true })
        open()
        fireEvent.click(await screen.findByRole('button', { name: 'Vertrag öffnen' }))
        await waitFor(() => expect(click).toHaveBeenCalled())
        expect(mocks.fetch).toHaveBeenCalledWith('/api/vehicle-purchase-payables/p1/contract', expect.anything())
        expect(createObjectURL).toHaveBeenCalled()
        click.mockRestore()
    })

    it('offers no contract link without a contract', async () => {
        open()
        expect(await screen.findByRole('button', { name: 'Vertrag hochladen' })).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Vertrag öffnen' })).not.toBeInTheDocument()
    })

    it('uploads the chosen contract file', async () => {
        open()
        const file = new File(['%PDF'], 'Kaufvertrag.pdf', { type: 'application/pdf' })
        fireEvent.change(await screen.findByLabelText('Vertragsdatei'), { target: { files: [file] } })
        await waitFor(() => expect(posted()).toHaveLength(1))
        const [url, init] = posted()[0]
        expect(url).toBe('/api/vehicle-purchase-payables/p1/contract')
        expect((init.body as FormData).get('file')).toMatchObject({ name: 'Kaufvertrag.pdf' })
    })
})

describe('supplier bill of a received car (AUT-4605)', () => {
    const billable = { ...detail, can_enter_bill: true }
    const bill = {
        invoice_number: 'RE-77',
        invoice_date: '2026-03-30',
        gross: '1230.00',
        difference: '230.00',
        decision: 'ACCEPTED',
        booking_date: '2026-04-01',
        tax_check_required: true,
    }
    const startBill = async () => fireEvent.click(await screen.findByRole('button', { name: 'Rechnung abgleichen' }))
    const fill = () => {
        fireEvent.change(screen.getByLabelText('Rechnungsnummer'), { target: { value: 'RE-77' } })
        fireEvent.change(screen.getByLabelText('Rechnung (PDF)'), { target: { files: [new File(['%PDF'], 'r.pdf', { type: 'application/pdf' })] } })
    }
    const sent = () => posted()[0][1].body as FormData

    it('confirms a bill over the received price with one button', async () => {
        serve(page([row]), billable)
        open()
        await startBill()
        const confirm = screen.getByRole('button', { name: 'Betrag bestätigen' })
        expect(confirm).toBeDisabled()
        expect(screen.getByText('Rechnungsnummer eingeben')).toBeInTheDocument()
        fill()
        expect(screen.queryByRole('radio')).not.toBeInTheDocument()
        fireEvent.click(confirm)
        await waitFor(() => expect(posted()).toHaveLength(1))
        expect(posted()[0][0]).toBe('/api/vehicle-purchase-bills/p1')
        expect(sent().get('net')).toBe('1000')
        expect(sent().get('vat')).toBe('0')
        expect(sent().get('file')).toMatchObject({ name: 'r.pdf' })
    })

    it('prefills net and VAT of a car bought with shown VAT', async () => {
        serve(page([row]), { ...billable, amount: '23800.00', included_vat: '3800.00' })
        open()
        await startBill()
        fill()
        fireEvent.click(screen.getByRole('button', { name: 'Betrag bestätigen' }))
        await waitFor(() => expect(posted()).toHaveLength(1))
        expect(sent().get('net')).toBe('20000')
        expect(sent().get('vat')).toBe('3800')
    })

    it('shows the difference and lets accounting complain about it', async () => {
        serve(page([row]), billable)
        open()
        await startBill()
        fill()
        fireEvent.change(screen.getByLabelText('Netto (€)'), { target: { value: '1230' } })
        expect(screen.getByText(/Unterschied zum Ankauf: .*230,00/)).toBeInTheDocument()
        expect(screen.getByRole('radio', { name: 'Unterschied übernehmen' })).toBeChecked()
        fireEvent.click(screen.getByRole('radio', { name: 'Beanstanden' }))
        fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
        await waitFor(() => expect(posted()).toHaveLength(1))
        expect(sent().get('decision')).toBe('COMPLAINT')
    })

    it('shows an entered bill with the locked-month and tax hints and no second entry', async () => {
        serve(page([row]), { ...detail, bill })
        open()
        expect(await screen.findByText(/Rechnung RE-77/)).toBeInTheDocument()
        expect(screen.getByText(/Unterschied übernommen: .*230,00/)).toBeInTheDocument()
        expect(screen.getByText(/Monat gesperrt: gebucht am/)).toBeInTheDocument()
        expect(screen.getByText(/Steuer prüfen/)).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Rechnung öffnen' })).toBeEnabled()
        expect(screen.queryByRole('button', { name: 'Rechnung abgleichen' })).not.toBeInTheDocument()
    })

    it('offers sales no bill entry', async () => {
        mocks.role = 'SALES'
        serve(page([row]), billable)
        open()
        await screen.findByRole('button', { name: 'Vertrag hochladen' })
        expect(screen.queryByRole('button', { name: 'Rechnung abgleichen' })).not.toBeInTheDocument()
    })

    const missing = (data: unknown[]) => ({ data, meta: { total: data.length, page: 1, pageSize: 10, pageCount: 1 } })

    it('lists the cars without a bill with their age', async () => {
        mocks.fetch.mockImplementation(async () => json(missing([{ id: 'p1', purchase_number: 'VP-1', seller_name: 'Autohaus AG', vehicle: 'VW Golf', amount: '1000.00', received_at: '2026-01-01T00:00:00.000Z', age_days: 12 }])))
        renderView('?type=vehicle&bills=missing')
        expect(await screen.findByText('seit 12 Tagen')).toBeInTheDocument()
        expect(screen.getByRole('link', { name: /Autohaus AG/ })).toHaveAttribute('href', expect.stringContaining('payable=p1'))
    })

    it('says so when no bill is missing, and shows the server error', async () => {
        mocks.fetch.mockImplementation(async () => json(missing([])))
        renderView('?type=vehicle&bills=missing')
        expect(await screen.findByText('Zu jedem Ankauf liegt die Rechnung vor')).toBeInTheDocument()
        cleanup()
        mocks.fetch.mockImplementation(async () => json({ message: 'kaputt' }, 500))
        renderView('?type=vehicle&bills=missing')
        expect(await screen.findByRole('alert')).toBeInTheDocument()
    })
})
