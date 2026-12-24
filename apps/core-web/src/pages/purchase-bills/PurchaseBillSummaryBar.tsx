import { useTranslation } from 'react-i18next'
import { formatCurrency } from '@/lib/format'
import type { PurchaseInvoiceSummary } from '@/api/purchase-invoice-summary'
import type { PurchaseInvoiceDueFilter } from '@/api/purchase-invoice-filters'

export type PurchaseBillSummaryKey = 'open' | 'overdue' | 'due_soon' | 'skonto'

const TILES: readonly PurchaseBillSummaryKey[] = ['open', 'overdue', 'due_soon']

/** Which tile is the applied filter: a due filter wins, a bare posted status is "open". */
export function activeSummaryTile(
    status: string | undefined,
    due: PurchaseInvoiceDueFilter | undefined,
): PurchaseBillSummaryKey | undefined {
    if (due) return due === 'overdue' || due === 'due_soon' ? due : undefined
    return status === 'POSTED' ? 'open' : undefined
}

type Props = {
    summary: PurchaseInvoiceSummary | undefined
    isError: boolean
    active: PurchaseBillSummaryKey | undefined
    onSelect: (key: PurchaseBillSummaryKey) => void
    tiles?: readonly PurchaseBillSummaryKey[]
}

/** Header sums of the bill list; each tile applies its filter, a second click clears it. */
export function PurchaseBillSummaryBar({ summary, isError, active, onSelect, tiles = TILES }: Props) {
    const { t } = useTranslation('finance')
    if (isError) {
        return <p className="mb-4 text-sm text-muted-foreground" role="status">{t('purchaseBills.list.summary.loadFailed')}</p>
    }
    return (
        <div
            className={`mb-4 grid gap-2 ${tiles.length > 3 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}
            role="group"
            aria-label={t('purchaseBills.list.summary.title')}
            data-testid="purchase-bill-summary"
        >
            {tiles.map((key) => {
                const bucket = summary?.[key]
                const pressed = active === key
                return (
                    <button
                        key={key}
                        type="button"
                        aria-pressed={pressed}
                        onClick={() => onSelect(key)}
                        data-testid={`purchase-bill-summary-${key}`}
                        className={`flex min-h-11 flex-col items-start rounded-md border px-3 py-2 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${pressed ? 'border-primary bg-accent' : 'bg-card'} ${key === 'overdue' && bucket && bucket.count > 0 ? 'text-destructive' : ''}`}
                    >
                        <span className="text-xs leading-tight text-muted-foreground">{t(`purchaseBills.list.summary.${key}`)}</span>
                        <span className="text-sm font-semibold tabular-nums sm:text-lg">
                            {bucket ? formatCurrency(parseFloat(bucket.amount)) : '–'}
                        </span>
                        {bucket && (
                            <span className="text-xs text-muted-foreground">
                                {t('purchaseBills.list.summary.count', { count: bucket.count })}
                            </span>
                        )}
                    </button>
                )
            })}
        </div>
    )
}
