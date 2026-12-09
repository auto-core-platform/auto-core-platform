import { useTranslation } from 'react-i18next'
import { useStockTransferOpenSteps } from '@/api/stock-transfers'
import { Badge } from '@/components/ui/badge'

/** Open transfer steps of the active site next to the menu entry (AUT-1682). Hidden at zero. */
export function StockTransferNavBadge({ activeSiteId }: { activeSiteId: string }) {
  const { t } = useTranslation('nav')
  const { data: count = 0 } = useStockTransferOpenSteps(activeSiteId)
  if (count === 0) return null
  return (
    <Badge
      variant="secondary"
      className="ml-auto shrink-0 px-1.5 py-0 text-xs"
      aria-label={t('aria.stockTransfersOpenSteps', { count })}
      data-testid="stock-transfers-open-steps"
    >
      {count}
    </Badge>
  )
}
