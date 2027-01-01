import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { PayablesCreditNotes, VendorCreditNotesCard } from './VendorCreditNotesCard'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
const state = vi.hoisted(() => ({ role: 'OWNER' as 'OWNER' | 'TECH' }))
vi.mock('@/access/use-access', async () => {
    const { accessForRole } = await import('@/access/test-access')
    return { useAccess: () => accessForRole(state.role) }
})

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

describe('changing the cost type from Cmd+K (AUT-4885)', () => {
    beforeEach(() => {
        state.role = 'OWNER'
        vi.mocked(fetchWithAuth).mockImplementation(() =>
            Promise.resolve(
                new Response(
                    JSON.stringify({
                        data: [note('GS-1'), { ...note('GS-2'), cost_type: 'FREIGHT' }],
                        meta: { page: 1, pageSize: 20, totalCount: 2, pageCount: 1, hasMore: false },
                        open_total: '120.00',
                    }),
                ),
            ),
        )
    })

    const pages = [
        ['payables', <PayablesCreditNotes vendorId={undefined} />],
        ['supplier', <VendorCreditNotesCard vendorId="v1" vendorName="Teile GmbH" />],
    ] as const

    async function show(page: ReactNode) {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        render(<QueryClientProvider client={client}>{page}</QueryClientProvider>)
        await screen.findByText(/GS-2/)
        const palette = renderHook(() => useMountedPageActions())
        return palette.result.current.find((item) => item.id === 'vendorCreditNote.costType')
    }

    it.each(pages)('lists the credits of the %s page and opens the dialog for the chosen one', async (_name, page) => {
        const action = await show(page)
        expect(action?.children?.map((child) => child.label)).toEqual([expect.stringContaining('GS-1'), expect.stringContaining('GS-2')])

        act(() => action?.children?.[1].onSelect())

        const dialog = await screen.findByRole('dialog')
        expect(dialog).toHaveTextContent('GS-2')
        expect(within(dialog).getByRole('combobox')).toHaveValue('FREIGHT')
    })

    it.each(pages)('is not offered on the %s page to a role that cannot edit bills', async (_name, page) => {
        state.role = 'TECH'

        expect(await show(page)).toBeUndefined()
        expect(screen.queryByRole('button', { name: /change cost type|kostenart ändern/i })).not.toBeInTheDocument()
    })
})
