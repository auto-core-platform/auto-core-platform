import { useTranslation } from 'react-i18next'
import type { PurchaseInvoice } from '@/api/types'
import { Badge } from '@/components/ui/badge'
import { getPurchaseBillDueState } from './purchase-bill-due'

/** "Überfällig (n Tage)" / "Fällig in n Tagen" for posted, unpaid bills; renders nothing otherwise. */
export function PurchaseBillDueBadge({ bill }: { bill: Pick<PurchaseInvoice, 'status' | 'due_date' | 'open_amount'> }) {
    const { t } = useTranslation('finance')
    const state = getPurchaseBillDueState(bill)
    if (!state) return null
    if (state.kind === 'overdue') {
        return (
            <Badge variant="destructive" data-testid="purchase-bill-due-badge">
                {t('purchaseBills.due.overdue', { count: state.days })}
            </Badge>
        )
    }
    return (
        <Badge
            variant="outline"
            className="border-warning/40 bg-warning/10 text-warning"
            data-testid="purchase-bill-due-badge"
        >
            {state.days === 0 ? t('purchaseBills.due.today') : t('purchaseBills.due.soon', { count: state.days })}
        </Badge>
    )
}
