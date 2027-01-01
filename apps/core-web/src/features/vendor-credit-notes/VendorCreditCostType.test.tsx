import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import type { VendorCreditNote } from '@/api/vendor-credit-notes'
import deErrors from '../../../../../locales/de/errors.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { VendorCreditCostTypeDialog } from './VendorCreditCostTypeDialog'
import { VendorCreditNoteDialog } from './VendorCreditNoteDialog'

registerGermanUiForTests()

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/features/purchase-bills/hooks/usePurchaseTaxPolicy', () => ({
    usePurchaseTaxPolicy: () => ({ defaultRate: 20, allowedRates: [0, 10, 13, 20] }),
}))

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function show(ui: ReactNode) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

const costType = () => screen.getByLabelText('Kostenart')

describe('cost type of a new supplier credit (AUT-4885)', () => {
    beforeEach(() => {
        vi.mocked(fetchWithAuth).mockReset()
        vi.mocked(fetchWithAuth).mockImplementation((url) => {
            if (!String(url).includes('cost-type-proposal')) return Promise.resolve(json({ lockDay: null }))
            const atTen = String(url).includes('taxRate=10')
            return Promise.resolve(json(atTen ? { cost_type: 'FREIGHT', several: false } : { cost_type: 'PARTS', several: true }))
        })
    })

    async function save() {
        fireEvent.change(screen.getByLabelText('Gutschriftsnummer'), { target: { value: 'GS-1' } })
        fireEvent.change(screen.getByLabelText('Betrag (brutto)'), { target: { value: '120' } })
        fireEvent.change(screen.getByLabelText('Beleg'), { target: { files: [new File(['pdf'], 'gs.pdf', { type: 'application/pdf' })] } })
        fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
        return waitFor(() => {
            const post = vi.mocked(fetchWithAuth).mock.calls.find(([url]) => url === '/api/vendor-credit-notes')
            expect(post).toBeDefined()
            return post?.[1]?.body as FormData
        })
    }

    const showForBill = () => show(<VendorCreditNoteDialog vendorId="v1" bill={{ id: 'bill-1', number: 'ER-1' }} onClose={vi.fn()} />)

    it('proposes the cost type of the bill at the chosen VAT rate and says when there are several', async () => {
        showForBill()

        await waitFor(() => expect(costType()).toHaveValue('PARTS'))
        expect(costType()).toHaveAccessibleDescription('Mehrere Kostenarten in der Rechnung. Vorschlag prüfen.')

        fireEvent.change(screen.getByLabelText('Steuersatz'), { target: { value: '10' } })

        await waitFor(() => expect(costType()).toHaveValue('FREIGHT'))
        expect(costType()).not.toHaveAccessibleDescription()
        // Not picked: the server takes it from the bill.
        expect((await save()).has('costType')).toBe(false)
    })

    it.each([
        ['FREIGHT', 'FREIGHT'],
        ['', ''],
    ])('sends the picked cost type %j', async (value, sent) => {
        showForBill()
        await waitFor(() => expect(costType()).toHaveValue('PARTS'))

        fireEvent.change(costType(), { target: { value } })

        expect(costType()).toHaveValue(value)
        expect(costType()).not.toHaveAccessibleDescription()
        expect((await save()).get('costType')).toBe(sent)
    })

    it('asks for no proposal without a bill and starts without a cost type', () => {
        show(<VendorCreditNoteDialog vendorId="v1" onClose={vi.fn()} />)

        expect(costType()).toHaveValue('')
        expect(costType()).toBeEnabled()
        expect(vi.mocked(fetchWithAuth).mock.calls.some(([url]) => String(url).includes('cost-type-proposal'))).toBe(false)
    })
})

describe('changing the cost type of a recorded credit (AUT-4885)', () => {
    const note = { id: 'n1', credit_number: 'GS-1', cost_type: 'PARTS' } as VendorCreditNote

    function change(answer: Response) {
        vi.mocked(fetchWithAuth).mockReset()
        vi.mocked(fetchWithAuth).mockResolvedValue(answer)
        const onClose = vi.fn()
        show(<VendorCreditCostTypeDialog note={note} onClose={onClose} />)
        expect(costType()).toHaveValue('PARTS')
        fireEvent.change(costType(), { target: { value: '' } })
        fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
        return onClose
    }

    it('saves "no cost type" and closes', async () => {
        const onClose = change(json({ ...note, cost_type: null }))

        await waitFor(() => expect(onClose).toHaveBeenCalled())
        expect(vi.mocked(fetchWithAuth)).toHaveBeenCalledWith(
            '/api/vendor-credit-notes/n1/cost-type',
            expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ costType: null }) }),
        )
    })

    it('stays open and says that an exported credit keeps its cost type', async () => {
        const onClose = change(json({ code: 'VENDOR_CREDIT_NOTE_EXPORTED', message: 'x' }, 409))

        expect(await screen.findByRole('alert')).toHaveTextContent(deErrors.codes.VENDOR_CREDIT_NOTE_EXPORTED)
        expect(onClose).not.toHaveBeenCalled()
    })
})
