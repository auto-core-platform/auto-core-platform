import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { PurchaseInvoice } from '@/api/types'
import { formatCurrency, formatDateTime } from '@/lib/format'
import { historyUserName, purchaseBillHistory, type PurchaseBillHistoryStep } from './purchase-bill-history'

const STEP_TEXT = {
    created: 'purchaseBills.history.created',
    posted: 'purchaseBills.history.posted',
    paid: 'purchaseBills.history.paid',
    offset: 'purchaseBills.history.offset',
    paymentCancelled: 'purchaseBills.history.paymentCancelled',
    cancelled: 'purchaseBills.cancel.cancelledBy',
    returned: 'purchaseBills.differences.returnedBy',
    held: 'purchaseBills.hold.history.held',
    released: 'purchaseBills.hold.history.released',
} as const satisfies Record<PurchaseBillHistoryStep['kind'], string>

function HistoryStep({ step }: { step: PurchaseBillHistoryStep }) {
    const { t } = useTranslation('finance')
    return (
        <li className="py-2 text-sm break-words" data-testid={`purchase-history-${step.kind}`}>
            <p>
                {t(STEP_TEXT[step.kind], {
                    user: historyUserName(step.user) || t('placeholders.missing', { ns: 'common' }),
                    date: formatDateTime(step.at),
                    amount: step.amount == null ? '' : formatCurrency(step.amount),
                })}
            </p>
            {step.difference && (
                <p className="text-muted-foreground">
                    {t('purchaseBills.history.difference', {
                        document: formatCurrency(step.difference.documentTotal),
                        amount: formatCurrency(step.difference.amount),
                    })}
                </p>
            )}
            {step.holdReason && (
                <p className="text-muted-foreground">
                    {t(`purchaseBills.hold.reasons.${step.holdReason}`)}
                    {step.amount == null ? null : ` · ${formatCurrency(step.amount)}`}
                </p>
            )}
            {step.despiteHold && <p className="text-muted-foreground">{t('purchaseBills.hold.history.paidDespite')}</p>}
            {step.reason && <p className="text-muted-foreground">{step.reason}</p>}
        </li>
    )
}

/** Who did what and when with a bill (AUT-3270), plus links to counter-entries (AUT-2878). */
export function PurchaseBillHistorySection({ invoice }: { invoice: PurchaseInvoice }) {
    const { t } = useTranslation('finance')
    const reverses = invoice.reverses_invoice
    const reversals = invoice.reversals ?? []

    return (
        <section className="bg-card rounded-lg border p-6 space-y-2" aria-labelledby="purchase-history-heading" data-testid="purchase-bill-history">
            <h2 id="purchase-history-heading" className="text-lg font-semibold">
                {t('purchaseBills.history.title')}
            </h2>
            <ol className="divide-y">
                {purchaseBillHistory(invoice).map((step) => (
                    <HistoryStep key={step.key} step={step} />
                ))}
            </ol>
            {reverses && (
                <p className="text-sm">
                    <Link to={`/purchase-bills/${reverses.id}`} className="underline underline-offset-4 hover:text-primary">
                        {t('purchaseBills.counterEntry.reversesNotice', {
                            number: reverses.invoice_number || reverses.vendor_invoice_number,
                        })}
                    </Link>
                    {invoice.cancel_reason && (
                        <span className="block mt-1 text-muted-foreground">{invoice.cancel_reason}</span>
                    )}
                </p>
            )}
            {reversals.map((rev) => (
                <p key={rev.id} className="text-sm">
                    <Link to={`/purchase-bills/${rev.id}`} className="underline underline-offset-4 hover:text-primary">
                        {t('purchaseBills.counterEntry.reversedByNotice', {
                            number: rev.invoice_number || rev.vendor_invoice_number,
                        })}
                    </Link>
                </p>
            ))}
        </section>
    )
}
