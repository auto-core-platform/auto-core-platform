import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import type { BoardOrder } from '@/api/workshop'

/** AUT-3741: short warranty mark next to the order number, so the card does not grow. */
export function WarrantyMark({ order }: { order: BoardOrder }) {
  const { t } = useTranslation('workshop')
  if (!order.isWarranty) return null
  return (
    <Badge variant="outline" className="px-1.5 font-sans">
      {t('orderCard.warrantyMark')}
    </Badge>
  )
}

/**
 * AUT-3741: without any work the card shows the reported concern on one line beside the badges.
 * Next to the 44px assign button the concern goes under the badges, inside the button's height,
 * so a 288px lane neither wraps the button nor grows the card.
 */
export function BadgesWithConcern({
  order,
  besideButton,
  keepWidth = false,
  children,
}: {
  order: BoardOrder
  besideButton: boolean
  /** AUT-3757: with the status button too, the buttons move below instead of squeezing the concern. */
  keepWidth?: boolean
  children: ReactNode
}) {
  const concern = order.tasks.length === 0 ? order.reportedIssue?.trim() : undefined
  if (!concern) return <>{children}</>
  return (
    <div
      className={cn(
        'flex flex-1',
        keepWidth ? 'min-w-32' : 'min-w-0',
        besideButton ? 'flex-col items-start gap-0.5' : 'items-center gap-1.5',
      )}
    >
      <div className={cn('flex flex-wrap items-center gap-1', besideButton && '[&>span]:px-1.5')}>{children}</div>
      <p
        data-testid={`order-card-concern-${order.id}`}
        title={concern}
        className={cn('truncate text-xs font-medium text-foreground', besideButton ? 'w-full' : 'min-w-0 flex-1')}
      >
        {concern}
      </p>
    </div>
  )
}
