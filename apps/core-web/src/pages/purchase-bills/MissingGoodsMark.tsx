import { useTranslation } from 'react-i18next'
import type { PurchaseInvoice } from '@/api/types'
import { Badge } from '@/components/ui/badge'

/** AUT-4594: marks a bill whose billed goods have not all arrived; payment stays possible. */
export function MissingGoodsMark({ bill }: { bill: Pick<PurchaseInvoice, 'has_missing_goods'> }) {
    const { t } = useTranslation('finance')
    if (!bill.has_missing_goods) return null
    return (
        <Badge variant="outline" className="border-warning text-warning" data-testid="missing-goods-mark">
            {t('purchaseBills.differences.missingMark')}
        </Badge>
    )
}
