import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { PayablesCreditNotes } from './VendorCreditNotesCard'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

const note = (number: string) => ({
    id: number,
    vendor_id: 'v1',
    vendor_name: 'Teile GmbH',
    credit_number: number,
    credit_date: '2026-01-05T00:00:00.000Z',
    total_amount: '60.00',
    remaining_amount: '60.00',
    tax_rate: '20.00',
    tax_code: 'DOMESTIC',
    cost_type: 'PARTS',
    purchase_invoice_id: null,
    purchase_invoice_number: null,
    document_filename: 'a.pdf',
})

const page = (number: string, current: number) =>
    new Response(
        JSON.stringify({
            data: [note(number)],
            meta: { page: current, pageSize: 1, totalCount: 2, pageCount: 2, hasMore: current < 2 },
            open_total: '120.00',
        }),
    )

describe('PayablesCreditNotes paging (AUT-2779)', () => {
    beforeEach(() => {
        vi.mocked(fetchWithAuth).mockImplementation((url) =>
            Promise.resolve(String(url).includes('page=2') ? page('GS-2', 2) : page('GS-1', 1)),
        )
    })

    it('shows the total of all open credit and loads the next page on request', async () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        render(
            <QueryClientProvider client={client}>
                <PayablesCreditNotes vendorId={undefined} />
            </QueryClientProvider>,
        )

        expect(await screen.findByRole('heading')).toHaveTextContent('120,00')
        expect(screen.queryByText(/GS-2/)).not.toBeInTheDocument()

        fireEvent.click(screen.getByRole('button', { name: /load more|mehr laden/i }))

        expect(await screen.findByText(/GS-2/)).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: /load more|mehr laden/i })).not.toBeInTheDocument()
    })
})
