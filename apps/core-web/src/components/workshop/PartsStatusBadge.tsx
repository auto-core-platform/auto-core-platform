import type { SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { formatNumber } from '@/lib/format/display'
import type { BoardOrder } from '@/api/workshop'

type PartLine = {
  id: string
  description: string
  itemNo: string
  quantity: number
  partExecutionStatus?: string | null
}

/** The part lines of the order that cause the WAITING/SHORTAGE state. */
export function getAffectedPartLines(order: BoardOrder): PartLine[] {
  const ids = new Set(order.partsAffectedLineItemIds ?? [])
  return order.tasks.flatMap((task) => task.lineItems.filter((line) => ids.has(line.id)))
}

/** Text of the parts state for badge, card border and screen readers. */
export function usePartsStatusLabel(order: BoardOrder): string | null {
  const { t } = useTranslation('workshop')
  const count = order.partsAffectedLineItemIds?.length ?? 0
  switch (order.partsStatus) {
    case 'READY':
      return t('orderCard.parts.READY')
    case 'WAITING':
      return t('orderCard.parts.WAITING', { count })
    case 'SHORTAGE':
      return t('orderCard.parts.SHORTAGE', { count })
    default:
      return null
  }
}

const stopDrag = (event: SyntheticEvent) => event.stopPropagation()

/** "Teile: nicht kommissioniert (2)": the parts state with the affected positions in a popover. */
export function PartsStatusBadge({ order }: { order: BoardOrder }) {
  const { t } = useTranslation('workshop')
  const label = usePartsStatusLabel(order)
  if (!label) return null
  const badge = <StatusBadge status={order.partsStatus} label={label} />
  const lines = getAffectedPartLines(order)
  if (lines.length === 0) {
    return <span data-testid={`parts-status-${order.id}`}>{badge}</span>
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid={`parts-status-${order.id}`}
          aria-label={t('orderCard.parts.detailsAria', { label })}
          className={cn(
            'inline-flex min-h-11 items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          )}
          onMouseDown={stopDrag}
          onPointerDown={stopDrag}
          onTouchStart={stopDrag}
        >
          {badge}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-72 space-y-2 p-3"
        data-testid={`parts-status-lines-${order.id}`}
        onMouseDown={stopDrag}
        onPointerDown={stopDrag}
        onTouchStart={stopDrag}
      >
        <p className="text-sm font-medium">{label}</p>
        <ul className="space-y-1.5">
          {lines.map((line) => (
            <li key={line.id} className="flex items-start justify-between gap-2 text-xs">
              <span className="break-words">
                {line.description} <span className="text-muted-foreground">({line.itemNo})</span> ×{' '}
                {formatNumber(line.quantity)}
              </span>
              {line.partExecutionStatus ? <StatusBadge status={line.partExecutionStatus} /> : null}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

/** Screen-reader text for the coloured card border. */
export function PartsBorderText({ order }: { order: BoardOrder }) {
  const { t } = useTranslation('workshop')
  const label = usePartsStatusLabel(order)
  if (!label) return null
  return <span className="sr-only">{t('orderCard.parts.borderAria', { label })}</span>
}
