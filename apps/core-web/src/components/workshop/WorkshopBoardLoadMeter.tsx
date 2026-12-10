import { useTranslation } from 'react-i18next'
import { formatNumber } from '@/lib/format/display'
import { cn } from '@/lib/utils'
import type { BoardOrder } from '@/api/workshop'
import { computeBoardLoad } from '@/pages/workshop/workshop-board-load'

const hours = (value: number) => formatNumber(value, { maximumFractionDigits: 1 })

/** Column header workload: "5,5 / 7,7 h", a bar and, on overload, red text with the excess. */
export function WorkshopBoardLoadMeter({
  orders,
  targetHours,
  columnId,
}: {
  orders: Pick<BoardOrder, 'plannedLaborHours'>[]
  /** Undefined: this column has no workload (unassigned, bays). Null: target hours unknown. */
  targetHours: number | null | undefined
  columnId: string
}) {
  const { t } = useTranslation('workshop')
  if (targetHours === undefined) return null
  const load = computeBoardLoad(orders, targetHours)
  const planned = hours(load.plannedHours)
  const target = load.targetHours
  const label =
    target === null
      ? t('board.load.plannedOnly', { planned })
      : t('board.load.ratio', { planned, target: hours(target) })
  const ariaLabel =
    target === null
      ? t('board.load.ariaPlannedOnly', { planned })
      : t('board.load.aria', { planned, target: hours(target) })

  return (
    <div data-testid={`board-column-load-${columnId}`} className="px-3 pb-2.5 -mt-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span
          aria-label={ariaLabel}
          className={cn('text-xs font-medium tabular-nums', load.isOverloaded ? 'text-destructive' : 'text-muted-foreground')}
        >
          {label}
        </span>
        {load.isOverloaded && (
          <span data-testid={`board-column-overload-${columnId}`} className="text-xs font-semibold text-destructive tabular-nums">
            {t('board.load.over', { hours: hours(load.overloadHours) })}
          </span>
        )}
      </div>
      {target !== null && (
        <div aria-hidden="true" className="mt-1 h-1.5 overflow-hidden rounded-full bg-border">
          <div
            className={cn('h-full rounded-full', load.isOverloaded ? 'bg-destructive' : 'bg-primary')}
            style={{ width: `${load.fillPercent}%` }}
          />
        </div>
      )}
    </div>
  )
}
