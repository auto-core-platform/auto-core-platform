import { useTranslation } from 'react-i18next'
import type { PurchaseInvoice } from '@/api/types'
import { StatusBadge } from '@/components/status/StatusBadge'
import { getPurchaseBillDueState } from './purchase-bill-due'

/** "Überfällig (n Tage)" / "Fällig in n Tagen" for posted, unpaid bills; renders nothing otherwise. */
export function PurchaseBillDueBadge({ bill }: { bill: Pick<PurchaseInvoice, 'status' | 'due_date' | 'open_amount'> }) {
    const { t } = useTranslation('finance')
    const state = getPurchaseBillDueState(bill)
    if (!state) return null
    const label =
        state.kind === 'overdue'
            ? t('purchaseBills.due.overdue', { count: state.days })
            : state.days === 0
              ? t('purchaseBills.due.today')
              : t('purchaseBills.due.soon', { count: state.days })
    return (
        <span data-testid="purchase-bill-due-badge">
            <StatusBadge status={state.kind === 'overdue' ? 'OVERDUE' : 'DUE_SOON'} label={label} />
        </span>
    )
}
