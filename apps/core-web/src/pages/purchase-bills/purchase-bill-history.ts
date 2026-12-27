import type { PurchaseInvoice, PurchaseInvoicePayment } from '@/api/types'

export type HistoryUser = PurchaseInvoicePayment['recorded_by_user']

export function historyUserName(user: HistoryUser | undefined): string {
    if (!user) return ''
    return [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email
}

export type PurchaseBillHistoryStep = {
    key: string
    kind: 'created' | 'posted' | 'paid' | 'offset' | 'paymentCancelled' | 'cancelled' | 'returned'
    at: string
    user: HistoryUser | undefined
    /** Paid or cancelled payment amount. */
    amount?: number
    /** Posted despite a different total on the supplier's document: that total and the confirmed difference. */
    difference?: { documentTotal: number; amount: number }
    reason?: string | null
}

function postedDifference(invoice: PurchaseInvoice): PurchaseBillHistoryStep['difference'] {
    if (invoice.document_total == null) return undefined
    const documentTotal = Number(invoice.document_total)
    const cents = Math.round((Number(invoice.total_amount) - documentTotal) * 100)
    return cents === 0 ? undefined : { documentTotal, amount: cents / 100 }
}

function paymentSteps(payment: PurchaseInvoicePayment): PurchaseBillHistoryStep[] {
    const amount = Number(payment.amount)
    const recorded: PurchaseBillHistoryStep = {
        key: `paid-${payment.id}`,
        kind: payment.vendor_credit_note ? 'offset' : 'paid',
        at: payment.createdAt,
        user: payment.recorded_by_user,
        amount,
    }
    if (!payment.cancelled_at) return [recorded]
    return [
        recorded,
        {
            key: `payment-cancelled-${payment.id}`,
            kind: 'paymentCancelled',
            at: payment.cancelled_at,
            user: payment.cancelled_by_user,
            amount,
        },
    ]
}

/** All recorded steps of a bill, oldest first. Bills posted before AUT-3270 have no posting step. */
export function purchaseBillHistory(invoice: PurchaseInvoice): PurchaseBillHistoryStep[] {
    const steps: PurchaseBillHistoryStep[] = [
        { key: 'created', kind: 'created', at: invoice.createdAt, user: invoice.created_by_user },
    ]
    if (invoice.posted_at) {
        steps.push({
            key: 'posted',
            kind: 'posted',
            at: invoice.posted_at,
            user: invoice.posted_by_user,
            difference: postedDifference(invoice),
        })
    }
    steps.push(...(invoice.payments ?? []).flatMap(paymentSteps))
    if (invoice.status === 'CANCELLED' && invoice.cancelled_at) {
        steps.push({
            key: 'cancelled',
            // A draft sent back to the supplier never got an internal number.
            kind: invoice.invoice_number ? 'cancelled' : 'returned',
            at: invoice.cancelled_at,
            user: invoice.cancelled_by_user,
            reason: invoice.cancel_reason,
        })
    }
    return steps.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
}
