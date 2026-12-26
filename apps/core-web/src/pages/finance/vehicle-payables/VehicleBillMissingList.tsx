import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useMissingVehicleBills } from '@/api/vehicle-purchase-bills'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import { VehicleListPager } from './VehicleListPager'

/** Received cars whose supplier bill has not arrived, oldest first (AUT-4605). */
export function VehicleBillMissingList({ page, onPage, hrefFor }: { page: number; onPage: (page: number) => void; hrefFor: (id: string) => string }) {
    const { t } = useTranslation('finance')
    const query = useMissingVehicleBills(page, true)
    const { data, meta } = query.data ?? {}
    return (
        <>
            {query.isError && <p role="alert" className="text-sm text-destructive">{getErrorMessage(query.error)}</p>}
            {query.isPending && <p className="text-sm text-muted-foreground">{t('vehiclePayables.loading')}</p>}
            {data && data.length === 0 && <p className="rounded-lg border p-4 text-sm text-muted-foreground">{t('vehiclePayables.bill.noneMissing')}</p>}
            {data && data.length > 0 && (
                <ul className="divide-y rounded-lg border bg-card">
                    {data.map((row) => (
                        <li key={row.id}>
                            <Link to={hrefFor(row.id)} className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 p-3 hover:bg-muted/50">
                                <span className="min-w-0">
                                    <span className="block break-words font-medium">{row.seller_name}</span>
                                    <span className="block break-words text-sm text-muted-foreground">{row.purchase_number} · {row.vehicle}</span>
                                </span>
                                <span className="text-right">
                                    <span className="block font-medium tabular-nums">{formatCurrency(Number(row.amount))}</span>
                                    <span className="block text-sm text-muted-foreground">{t('vehiclePayables.bill.age', { count: row.age_days })}</span>
                                </span>
                            </Link>
                        </li>
                    ))}
                </ul>
            )}
            <VehicleListPager page={page} pageCount={meta?.pageCount} onPage={onPage} />
        </>
    )
}
