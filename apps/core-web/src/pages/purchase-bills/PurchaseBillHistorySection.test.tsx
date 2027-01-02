import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import type { PurchaseInvoice } from '@/api/types'
import deFinance from '../../../../../locales/de/finance.json'
import { PurchaseBillHistorySection } from './PurchaseBillHistorySection'

const user = (firstName: string) => ({ id: firstName, firstName, lastName: 'Test', email: `${firstName}@example.com` })
const payment = {
    id: 'p1', amount: '50.00', discount_amount: '0.00', paid_at: '2026-01-12T00:00:00.000Z',
    createdAt: '2026-01-12T10:00:00.000Z', recorded_by_user: user('Paula'), cancelled_at: null, cancelled_by_user: null,
}

function renderHistory(bill: Record<string, unknown>) {
    const invoice = {
        id: 'pb-1', status: 'POSTED', invoice_number: 'ER-2026-0001', total_amount: '100.00', document_total: null,
        createdAt: '2026-01-10T09:00:00.000Z', created_by_user: user('Carla'), payments: [], ...bill,
    } as unknown as PurchaseInvoice
    render(
        <MemoryRouter>
            <PurchaseBillHistorySection invoice={invoice} />
        </MemoryRouter>,
    )
    return within(screen.getByTestId('purchase-bill-history'))
}

const steps = (history: ReturnType<typeof renderHistory>) =>
    history.getAllByRole('listitem').map((item) => item.getAttribute('data-testid')?.replace('purchase-history-', ''))

afterEach(cleanup)

describe('PurchaseBillHistorySection (AUT-3270)', () => {
    it('WHEN a bill was created, posted, paid and cancelled THEN every step shows person and time in order', () => {
        const history = renderHistory({
            status: 'CANCELLED',
            posted_at: '2026-01-11T09:00:00.000Z',
            posted_by_user: user('Bruno'),
            payments: [{ ...payment, cancelled_at: '2026-01-13T09:00:00.000Z', cancelled_by_user: user('Stefan') }],
            cancelled_at: '2026-01-14T09:00:00.000Z',
            cancelled_by_user: user('Sonja'),
            cancel_reason: 'Falscher Betrag',
        })

        expect(steps(history)).toEqual(['created', 'posted', 'paid', 'paymentCancelled', 'cancelled'])
        const items = history.getAllByRole('listitem')
        const people = ['Carla', 'Bruno', 'Paula', 'Stefan', 'Sonja']
        items.forEach((item, index) => expect(item).toHaveTextContent(`${people[index]} Test`))
        items.forEach((item) => expect(item).toHaveTextContent(/\d{2}\.\d{2}\.2026/))
        expect(items[2]).toHaveTextContent(/50,00/)
        expect(items[4]).toHaveTextContent('Falscher Betrag')
    })

    it('WHEN a counter-entry was created and posted at the same time THEN creation is listed first', () => {
        const history = renderHistory({ posted_at: '2026-01-10T09:00:00.000Z', posted_by_user: user('Carla') })

        expect(steps(history)).toEqual(['created', 'posted'])
    })

    it('WHEN a bill was posted despite a difference to the document THEN the confirmed amount is shown', () => {
        const history = renderHistory({
            total_amount: '133.20',
            document_total: '140.00',
            posted_at: '2026-01-11T09:00:00.000Z',
            posted_by_user: user('Bruno'),
        })

        const posted = history.getByTestId('purchase-history-posted')
        expect(posted).toHaveTextContent(/140,00/)
        expect(posted).toHaveTextContent(/-€\s6,80/)
    })

    it('WHEN bill and document match THEN no difference line is shown', () => {
        const history = renderHistory({ document_total: '100.00', posted_at: '2026-01-11T09:00:00.000Z' })

        expect(history.getByTestId('purchase-history-posted')).not.toHaveTextContent('Abweichung')
    })

    it('WHEN nothing was recorded for person and posting (older bill) THEN only the creation shows with a dash', () => {
        const history = renderHistory({ created_by_user: null })

        expect(steps(history)).toEqual(['created'])
        expect(history.getByTestId('purchase-history-created')).toHaveTextContent(/von –|von —/)
        expect(history.getByRole('heading', { name: deFinance.purchaseBills.history.title })).toBeInTheDocument()
    })

    it('WHEN a bill was held, released and paid while held again THEN who, when and why are listed (AUT-4911)', () => {
        const mark = { note: null, amount: null, hold_until: null, released_at: null, released_by_user: null, release_note: null }
        const history = renderHistory({
            holds: [
                {
                    ...mark, id: 'h1', reason: 'WRONG_PRICE', note: 'Angebot 80', amount: '20.00',
                    created_at: '2026-01-10T10:00:00.000Z', created_by_user: user('Petra'),
                    released_at: '2026-01-11T10:00:00.000Z', released_by_user: user('Anna'), release_note: 'Geklärt',
                },
                { ...mark, id: 'h2', reason: 'GOODS_DAMAGED', created_at: '2026-01-11T12:00:00.000Z', created_by_user: user('Petra') },
            ],
            payments: [{ ...payment, despite_hold: true, note: 'Lief schon' }],
        })

        expect(steps(history)).toEqual(['created', 'held', 'released', 'held', 'paid'])
        const [, held, released, , paid] = history.getAllByRole('listitem')
        const t = deFinance.purchaseBills.hold
        for (const text of ['Petra Test', t.reasons.WRONG_PRICE, '20,00', 'Angebot 80']) expect(held).toHaveTextContent(text)
        for (const text of ['Anna Test', 'Geklärt']) expect(released).toHaveTextContent(text)
        for (const text of [t.history.paidDespite, 'Lief schon']) expect(paid).toHaveTextContent(text)
    })

    it('WHEN a draft went back to the supplier THEN the history says returned, not cancelled', () => {
        const history = renderHistory({
            status: 'CANCELLED', invoice_number: null,
            cancelled_at: '2026-01-11T09:00:00.000Z', cancelled_by_user: user('Sonja'),
        })

        expect(steps(history)).toEqual(['created', 'returned'])
    })
})
