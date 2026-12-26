import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'
import { useVehiclePayables, type VehiclePayableRow } from '@/api/vehicle-payables'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/error-utils'
import { parseLocalDate } from '@/lib/date-utils'
import { formatCurrency, formatDate } from '@/lib/format'
import { VehicleBillMissingList } from './VehicleBillMissingList'
import { VehicleListPager } from './VehicleListPager'
import { VehiclePayableDialog } from './VehiclePayableDialog'
import { VehiclePayableStatusText } from './VehiclePayableFacts'

function PayableLine({ payable, to }: { payable: VehiclePayableRow; to: string }) {
    const { t } = useTranslation('finance')
    const due = parseLocalDate(payable.due_date)
    const refund = payable.status === 'REFUND_DUE'
    return (
        <li>
            <Link to={to} className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 p-3 hover:bg-muted/50">
                <span className="min-w-0">
                    <span className="block break-words font-medium">{payable.seller_name}</span>
                    <span className="block text-sm text-muted-foreground">
                        {payable.purchase_number} · {t('vehiclePayables.dueOn', { date: due ? formatDate(due) : '' })}
                    </span>
                </span>
                <span className="text-right">
                    <span className="block font-medium tabular-nums">
                        {formatCurrency(Number(refund ? payable.refund_amount : payable.status === 'OPEN' ? payable.open_amount : payable.amount))}
                    </span>
                    <span className="block text-sm"><VehiclePayableStatusText payable={payable} /></span>
                </span>
            </Link>
        </li>
    )
}

type Patch = (changes: Record<string, string | null>) => void

function PayableList({ params, patch, hrefFor }: { params: { status: 'open' | 'all'; page: number }; patch: Patch; hrefFor: (id: string) => string }) {
    const { t } = useTranslation('finance')
    const { status, page } = params
    const query = useVehiclePayables(params)
    const { data, meta, summary } = query.data ?? {}
    return (
        <>
            {summary && (
                <p role="status" className="text-sm font-medium tabular-nums" data-testid="vehicle-payables-summary">
                    {t('vehiclePayables.summary', {
                        count: summary.open_count,
                        amount: formatCurrency(Number(summary.open_amount)),
                        overdue: formatCurrency(Number(summary.overdue_amount)),
                    })}
                </p>
            )}
            <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" aria-pressed={status === 'all'} onClick={() => patch({ status: status === 'all' ? null : 'all', page: null })}>
                {t('vehiclePayables.showAll')}
            </Button>
            {query.isError && <p role="alert" className="text-sm text-destructive">{getErrorMessage(query.error)}</p>}
            {query.isPending && <p className="text-sm text-muted-foreground">{t('vehiclePayables.loading')}</p>}
            {data && data.length === 0 && <p className="rounded-lg border p-4 text-sm text-muted-foreground">{t('vehiclePayables.empty')}</p>}
            {data && data.length > 0 && (
                <ul className="divide-y rounded-lg border bg-card">
                    {data.map((payable) => <PayableLine key={payable.id} payable={payable} to={hrefFor(payable.id)} />)}
                </ul>
            )}
            <VehicleListPager page={page} pageCount={meta?.pageCount} onPage={(next) => patch({ page: String(next) })} />
        </>
    )
}

/** Payables of received vehicle purchases (AUT-4417): their own type on the payables page. */
export function VehiclePayablesView() {
    const { t } = useTranslation('finance')
    const [params, setParams] = useSearchParams()
    const missingBills = params.get('bills') === 'missing'
    const status = params.get('status') === 'all' ? 'all' : 'open'
    const page = Math.max(1, Number(params.get('page')) || 1)
    const selected = params.get('payable')
    const patch = (changes: Record<string, string | null>) => {
        const next = new URLSearchParams(params)
        for (const [key, value] of Object.entries(changes)) {
            if (value === null) next.delete(key)
            else next.set(key, value)
        }
        setParams(next, { replace: true })
    }
    const hrefFor = (id: string) => {
        const next = new URLSearchParams(params)
        next.set('payable', id)
        return `?${next}`
    }

    return (
        <div className="space-y-3">
            <Button type="button" variant={missingBills ? 'default' : 'outline'} className="min-h-11" data-action-exempt="ui-state" aria-pressed={missingBills} onClick={() => patch({ bills: missingBills ? null : 'missing', page: null })}>
                {t('vehiclePayables.bill.missing')}
            </Button>
            {missingBills
                ? <VehicleBillMissingList page={page} onPage={(next) => patch({ page: String(next) })} hrefFor={hrefFor} />
                : <PayableList params={{ status, page }} patch={patch} hrefFor={hrefFor} />}
            <VehiclePayableDialog id={selected} onClose={() => patch({ payable: null })} />
        </div>
    )
}
