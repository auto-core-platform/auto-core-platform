import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { registerGermanUiForTests } from '@/test/german-ui'
import { VehicleLoanSection } from './VehicleLoanSection'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({ role: 'SALES', fetch: vi.fn() }))
vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetch }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as 'SALES') }))

const record = {
    bank: 'Testbank',
    contract_number: 'K-1',
    amount: '9000.00',
    valid_until: '2031-03-31',
    letter_filename: null as string | null,
    papers_received_on: null as string | null,
    amounts: [{ amount: '9000.00', valid_until: null, recorded_at: '2031-01-01T10:00:00.000Z' }],
}
const empty = { record: null, declared: null, split: null, state: null, bank_paid_on: null, cancelled: false }
const known = {
    ...empty,
    record,
    split: { bank_amount: '9000.00', customer_share: '6000.00', customer_owes: '0.00' },
    state: 'AMOUNT_KNOWN',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const serve = (view: unknown) =>
    mocks.fetch.mockImplementation(async (_url: string, init?: RequestInit) => json(init?.method ? known : view))

function renderSection() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
        <QueryClientProvider client={client}>
            <MemoryRouter>
                <VehicleLoanSection purchaseId="p1" />
            </MemoryRouter>
        </QueryClientProvider>,
    )
}

const sent = (method: string) => mocks.fetch.mock.calls.filter(([, init]) => init?.method === method)
const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const button = (name: string) => screen.queryByRole('button', { name })

beforeEach(() => {
    mocks.role = 'SALES'
})
afterEach(() => {
    cleanup()
    mocks.fetch.mockReset()
})

describe('VehicleLoanSection (AUT-4601)', () => {
    it('records a loan with bank, contract number and amount', async () => {
        serve(empty)
        renderSection()
        fireEvent.click(await screen.findByRole('button', { name: 'Finanzierung erfassen' }))
        expect(button('Speichern')).toBeDisabled()
        expect(screen.getByText('Bank eingeben')).toBeInTheDocument()
        type(/^Bank/, 'Testbank')
        type(/Vertragsnummer/, 'K-1')
        type(/Ablösebetrag/, '9000,00')
        fireEvent.click(button('Speichern')!)
        await waitFor(() => expect(sent('PUT')).toHaveLength(1))
        expect(JSON.parse(sent('PUT')[0][1].body as string)).toEqual({ bank: 'Testbank', contract_number: 'K-1', amount: 9000 })
    })

    it('shows who gets what and every amount the bank named', async () => {
        serve({
            ...known,
            record: { ...record, amounts: [...record.amounts, { amount: '9085.00', valid_until: null, recorded_at: '2031-02-01T10:00:00.000Z' }] },
        })
        renderSection()
        const split = await screen.findByLabelText('Aufteilung')
        expect(within(split).getByText(/9\.000,00/)).toBeInTheDocument()
        expect(within(split).getByText(/6\.000,00/)).toBeInTheDocument()
        expect(within(split).queryByText('Kunde schuldet')).not.toBeInTheDocument()
        expect(screen.getByLabelText('Beträge der Bank').children).toHaveLength(2)
    })

    it('shows what the customer owes when the loan is higher than the value', async () => {
        serve({ ...known, split: { bank_amount: '11000.00', customer_share: '0.00', customer_owes: '2000.00' } })
        renderSection()
        const split = await screen.findByLabelText('Aufteilung')
        expect(within(split).getByText('Kunde schuldet')).toBeInTheDocument()
        expect(within(split).getByText(/2\.000,00/)).toBeInTheDocument()
    })

    it('shows only the bank part to a user who may not see the purchase price', async () => {
        serve({ ...known, split: { bank_amount: '9000.00', customer_share: null, customer_owes: null } })
        renderSection()
        const split = await screen.findByLabelText('Aufteilung')
        expect(within(split).getByText(/9\.000,00/)).toBeInTheDocument()
        expect(split.querySelectorAll('dd')).toHaveLength(1)
    })

    it('says that nothing is paid out while the amount is unknown', async () => {
        serve({
            ...known,
            record: { ...record, amount: null, amounts: [] },
            split: { bank_amount: null, customer_share: '0.00', customer_owes: '0.00' },
            state: 'LETTER_REQUESTED',
        })
        renderSection()
        expect(await screen.findByText('Schreiben angefordert')).toBeInTheDocument()
        expect(screen.getByText('Betrag offen: keine Auszahlung')).toBeInTheDocument()
    })

    it('records the papers once the bank is paid and locks the amount', async () => {
        serve({ ...known, state: 'PAID', bank_paid_on: '2031-02-01' })
        renderSection()
        fireEvent.click(await screen.findByRole('button', { name: 'Papiere erhalten' }))
        await waitFor(() => expect(sent('POST')).toHaveLength(1))
        expect(sent('POST')[0][0]).toBe('/api/vehicle-purchases/p1/loan/papers')
        expect(button('Speichern')).not.toBeInTheDocument()
        expect(button('Finanzierung entfernen')).not.toBeInTheDocument()
    })

    it('removes the loan only after the confirmation', async () => {
        serve(known)
        renderSection()
        fireEvent.click(await screen.findByRole('button', { name: 'Finanzierung entfernen' }))
        const dialog = await screen.findByRole('alertdialog')
        expect(sent('DELETE')).toHaveLength(0)
        fireEvent.click(within(dialog).getByRole('button', { name: 'Finanzierung entfernen' }))
        await waitFor(() => expect(sent('DELETE')).toHaveLength(1))
    })

    it('shows a load failure', async () => {
        mocks.fetch.mockResolvedValue(json({}, 500))
        renderSection()
        expect(await screen.findByRole('alert')).toHaveTextContent('Finanzierung konnte nicht geladen werden')
    })

    it('asks for nothing when the role may not read purchases', () => {
        mocks.role = 'ACCOUNTING'
        serve(known)
        renderSection()
        expect(screen.queryByRole('heading', { name: 'Offene Finanzierung' })).not.toBeInTheDocument()
        expect(mocks.fetch).not.toHaveBeenCalled()
    })
})
