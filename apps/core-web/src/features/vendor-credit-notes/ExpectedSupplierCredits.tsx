import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useExpectedSupplierCredits } from '@/api/vendor-credit-notes'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'

/** AUT-4594: supplier credits still expected from complaints; nothing renders without one. */
export function PayablesExpectedCredits({ vendorId }: { vendorId: string | undefined }) {
    const { t } = useTranslation('finance')
    const { data, error } = useExpectedSupplierCredits(vendorId)
    if (error) return <p role="alert" className="text-sm text-destructive">{getErrorMessage(error)}</p>
    if (!data || data.length === 0) return null
    return (
        <section className="rounded-lg border p-4" aria-labelledby="expected-credit-heading" data-testid="expected-credits">
            <h2 id="expected-credit-heading" className="text-lg font-semibold">
                {t('vendorCredit.expectedTitle')}
            </h2>
            <ul className="divide-y">
                {data.map((credit) => (
                    <li key={credit.purchase_invoice_id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                        <Link
                            to={`/purchase-bills/${credit.purchase_invoice_id}`}
                            className="inline-flex min-h-11 min-w-0 items-center break-words font-medium text-primary hover:underline"
                        >
                            {credit.vendor_name} · {credit.purchase_invoice_number}
                        </Link>
                        <span className="text-sm font-medium">{formatCurrency(Number(credit.open_amount))}</span>
                    </li>
                ))}
            </ul>
        </section>
    )
}
