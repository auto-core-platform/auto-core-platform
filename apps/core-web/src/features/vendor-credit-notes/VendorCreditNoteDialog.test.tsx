import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { registerGermanUiForTests } from '@/test/german-ui'
import { VendorCreditNoteDialog } from './VendorCreditNoteDialog'

registerGermanUiForTests()

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/features/purchase-bills/hooks/usePurchaseTaxPolicy', () => ({
    usePurchaseTaxPolicy: () => ({ defaultRate: 20, allowedRates: [0, 10, 13, 20] }),
}))

// Everything up to the end of 2099 is locked, so today's credit date moves whenever the test runs.
const LOCK = '2099-12-31'

describe('VendorCreditNoteDialog posting date (AUT-4613)', () => {
    beforeEach(() => {
        vi.mocked(fetchWithAuth).mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ lockDay: LOCK }))))
    })

    function renderDialog() {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        render(
            <QueryClientProvider client={client}>
                <VendorCreditNoteDialog vendorId="v1" bill={{ id: 'bill-1', number: 'ER-1' }} onClose={vi.fn()} />
            </QueryClientProvider>,
        )
    }

    it('asks for the lock of the bill and offers the first open day with a note', async () => {
        renderDialog()

        await waitFor(() => expect(screen.getByLabelText('Buchungsdatum')).toHaveValue('01.01.2100'))
        expect(screen.getByTestId('posting-date-note')).toHaveTextContent('Buchung am 01.01.')
        expect(vi.mocked(fetchWithAuth)).toHaveBeenCalledWith('/api/purchase-invoices/posting-lock?billId=bill-1')
    })

    function fillRequiredFields() {
        fireEvent.change(screen.getByLabelText('Gutschriftsnummer'), { target: { value: 'GS-1' } })
        fireEvent.change(screen.getByLabelText('Betrag (brutto)'), { target: { value: '120' } })
        const file = new File(['pdf'], 'gs.pdf', { type: 'application/pdf' })
        fireEvent.change(screen.getByLabelText('Beleg'), { target: { files: [file] } })
    }

    it('refuses a locked posting day and says why saving is off', async () => {
        renderDialog()
        await screen.findByTestId('posting-date-note')
        fillRequiredFields()
        const save = screen.getByRole('button', { name: 'Speichern' })
        expect(save).toBeEnabled()

        fireEvent.change(screen.getByLabelText('Buchungsdatum'), { target: { value: '31.12.2099' } })

        expect(save).toBeDisabled()
        expect(screen.getByText('Buchungsdatum korrigieren')).toBeInTheDocument()
    })

    it('sends the chosen posting day on save', async () => {
        renderDialog()
        await screen.findByTestId('posting-date-note')
        fillRequiredFields()

        fireEvent.change(screen.getByLabelText('Buchungsdatum'), { target: { value: '05.01.2100' } })
        fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

        await waitFor(() => {
            const post = vi.mocked(fetchWithAuth).mock.calls.find(([url]) => url === '/api/vendor-credit-notes')
            expect((post?.[1]?.body as FormData | undefined)?.get('postingDate')).toBe('2100-01-05')
        })
    })
})
