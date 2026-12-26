import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { PurchaseInvoice } from '@/api/types'
import { usePurchaseBillStatusLabel } from './purchase-bill-status'
import { StatusBadge } from '@/components/status/StatusBadge'
import { parseLocalDate } from '@/lib/date-utils'
import { formatCurrency, formatDate } from '@/lib/format'
import { SkontoText } from '@/features/purchase-bills/components/SkontoText'
import { skontoFromSnapshot } from '@/features/purchase-bills/payment-terms'
import { PurchaseBillDueBadge } from './PurchaseBillDueBadge'
import { PurchaseBillLinesTable } from './PurchaseBillLinesTable'

function BillDate({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
    const { t } = useTranslation('finance')
    const date = parseLocalDate(value)

    return (
        <div>
            <p className="text-sm text-muted-foreground">{label}</p>
            <p className="text-base font-medium">
                {date ? formatDate(date) : t('placeholders.missing', { ns: 'common' })}
            </p>
            {children}
        </div>
    )
}

/** AUT-4613: the posting date is only worth a field when it is not the bill date. */
function hasOwnPostingDate(invoice: PurchaseInvoice): invoice is PurchaseInvoice & { posting_date: string } {
    return Boolean(invoice.posting_date) && invoice.posting_date?.slice(0, 10) !== invoice.invoice_date.slice(0, 10)
}

/** AUT-4594: the supplier credit a complaint on this bill waits for. */
function ExpectedCreditNote({ invoice }: { invoice: PurchaseInvoice }) {
    const { t } = useTranslation('finance')
    if (!(Number(invoice.expected_credit_total ?? 0) > 0)) return null
    const open = Number(invoice.expected_credit_open ?? 0)
    return (
        <p className="mt-4 text-sm font-medium" data-testid="bill-expected-credit">
            {open > 0
                ? t('purchaseBills.differences.expectedCreditOpen', { amount: formatCurrency(open) })
                : t('purchaseBills.differences.expectedCreditClosed')}
        </p>
    )
}

/** Read-only summary of a posted or paid purchase bill: number, vendor, total, dates and line items. */
export function PurchaseBillSummaryCard({ invoice }: { invoice: PurchaseInvoice }) {
    const { t } = useTranslation('finance')
    const hasPayments = parseFloat(invoice.paid_amount) > 0
    const statusLabel = usePurchaseBillStatusLabel()
    const skonto = skontoFromSnapshot(invoice, new Date())

    return (
        <div className="bg-card rounded-lg border p-6">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
                <div className="min-w-0">
                    <h1 className="text-2xl font-semibold tracking-tight">{invoice.invoice_number ?? invoice.vendor_invoice_number}</h1>
                    {invoice.invoice_number && (
                        <p className="text-sm text-muted-foreground">
                            {t('columns.billNumber')} {invoice.vendor_invoice_number}
                        </p>
                    )}
                    <p className="text-muted-foreground">
                        {invoice.vendor ? (
                            <Link to={`/vendors/${invoice.vendor.id}`} className="inline-flex min-h-11 items-center font-medium text-primary hover:underline">
                                {invoice.vendor.name}
                            </Link>
                        ) : null}
                    </p>
                </div>
                <div className="text-right">
                    <div className="text-3xl font-bold">{formatCurrency(parseFloat(invoice.total_amount))}</div>
                    <div className="mt-1 flex justify-end">
                        <StatusBadge status={invoice.status} label={statusLabel(invoice)} />
                    </div>
                    {hasPayments && (
                        <p className="mt-2 text-sm text-muted-foreground">
                            {t('purchaseBills.detail.paidAmount')} {formatCurrency(parseFloat(invoice.paid_amount))} ·{' '}
                            {t('purchaseBills.detail.openAmount')} {formatCurrency(parseFloat(invoice.open_amount))}
                        </p>
                    )}
                </div>
            </div>

            <div className="grid grid-cols-2 gap-6 pt-6 border-t">
                <BillDate label={t('columns.issueDate')} value={invoice.invoice_date} />
                {hasOwnPostingDate(invoice) && <BillDate label={t('postingDate.label')} value={invoice.posting_date} />}
                <BillDate label={t('columns.dueDate')} value={invoice.due_date}>
                    <div className="mt-1">
                        <PurchaseBillDueBadge bill={invoice} />
                    </div>
                </BillDate>
            </div>
            {skonto && (
                <p className="mt-4 text-sm text-muted-foreground" data-testid="bill-skonto-hint">
                    <SkontoText skonto={skonto} />
                </p>
            )}

            <ExpectedCreditNote invoice={invoice} />

            <PurchaseBillLinesTable lines={invoice.lines} totalAmount={invoice.total_amount} />
        </div>
    )
}
