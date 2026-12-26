import { useTranslation } from 'react-i18next'
import type { VehiclePayableDetail } from '@/api/vehicle-payables'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { parseLocalDate } from '@/lib/date-utils'
import { formatCurrency, formatDate } from '@/lib/format'

/** The entered supplier bill and what accounting still has to look at (AUT-4605). */
export function VehiclePayableBillFacts({ bill }: { bill: VehiclePayableDetail['bill'] | undefined }) {
    const { t } = useTranslation('finance')
    if (!bill) return null
    const day = (value: string) => {
        const date = parseLocalDate(value)
        return date ? formatDate(date) : ''
    }
    const amount = formatCurrency(Number(bill.difference))
    const moved = bill.booking_date && bill.booking_date !== bill.invoice_date
    return (
        <div className="space-y-2 text-sm">
            <p className="break-words font-medium tabular-nums">
                {t('vehiclePayables.bill.summary', { number: bill.invoice_number, date: day(bill.invoice_date), amount: formatCurrency(Number(bill.gross)) })}
            </p>
            {Number(bill.difference) !== 0 && (
                <p className="tabular-nums">{t(`vehiclePayables.bill.result.${bill.decision as 'ACCEPTED'}`, { amount })}</p>
            )}
            {moved && <p>{t('vehiclePayables.bill.locked', { date: day(bill.booking_date!) })}</p>}
            {bill.tax_check_required && (
                <Alert role="note">
                    <AlertDescription>{t('vehiclePayables.bill.taxCheck')}</AlertDescription>
                </Alert>
            )}
        </div>
    )
}
