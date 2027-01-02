import type { PurchaseInvoiceHoldReason } from '@/api/purchase-invoice-hold'
import type { PurchaseInvoice, PurchaseInvoicePayment } from '@/api/types'

export type HistoryUser = PurchaseInvoicePayment['recorded_by_user']

export function historyUserName(user: HistoryUser | undefined): string {
    if (!user) return ''
    return [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email
}

export type PurchaseBillHistoryStep = {
    key: string
    kind: 'created' | 'posted' | 'paid' | 'offset' | 'paymentCancelled' | 'cancelled' | 'returned' | 'held' | 'released'
    at: string
    user: HistoryUser | undefined
    /** Paid or cancelled payment amount. */
    amount?: number
    /** Posted despite a different total on the supplier's document: that total and the confirmed difference. */
    difference?: { documentTotal: number; amount: number }
    reason?: string | null
    /** Why the payment is held back (AUT-4911). */
    holdReason?: PurchaseInvoiceHoldReason
    /** Recorded although the bill was marked "do not pay". */
    despiteHold?: boolean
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
        despiteHold: payment.despite_hold,
        reason: payment.despite_hold ? payment.note : null,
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

function holdSteps(hold: NonNullable<PurchaseInvoice['holds']>[number]): PurchaseBillHistoryStep[] {
    const held: PurchaseBillHistoryStep = {
        key: `held-${hold.id}`,
        kind: 'held',
        at: hold.created_at,
        user: hold.created_by_user,
        amount: hold.amount == null ? undefined : Number(hold.amount),
        holdReason: hold.reason,
        reason: hold.note,
    }
    if (!hold.released_at) return [held]
    return [
        held,
        { key: `released-${hold.id}`, kind: 'released', at: hold.released_at, user: hold.released_by_user, reason: hold.release_note },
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
    steps.push(...(invoice.holds ?? []).flatMap(holdSteps))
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
