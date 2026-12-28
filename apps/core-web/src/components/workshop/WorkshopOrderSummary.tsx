import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import type { BoardOrder } from '@/api/workshop'

/** AUT-3741: short text marks next to the order number, so the card does not grow. */
export function OrderMarks({ order }: { order: BoardOrder }) {
  const { t } = useTranslation('workshop')
  return (
    <>
      {order.isWarranty ? <Badge variant="outline" className="px-1.5 font-sans">{t('orderCard.warrantyMark')}</Badge> : null}
      {order.purpose === 'STOCK_PREP' ? <Badge variant="outline" className="px-1.5 font-sans">{t('orderCard.stockPrepMark')}</Badge> : null}
    </>
  )
}

/** AUT-3741: without any work the card shows the reported concern, on one line in the badge row. */
export function OrderConcern({ order }: { order: BoardOrder }) {
  const concern = order.tasks.length === 0 ? order.reportedIssue?.trim() : undefined
  if (!concern) return null
  return (
    <p
      data-testid={`order-card-concern-${order.id}`}
      title={concern}
      className="min-w-24 flex-1 truncate text-xs font-medium text-foreground"
    >
      {concern}
    </p>
  )
}
