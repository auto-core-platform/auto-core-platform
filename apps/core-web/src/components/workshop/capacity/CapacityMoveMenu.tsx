import { MoreVertical } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { type CapacityMoveOptions, type CapacityMoveRequest } from '@/features/workshop/capacity/capacity-move'
import { formatDateLabel } from '@/features/workshop/planner/planner-time'
import { formatTimeInZone } from '@/lib/format'

type CapacityMoveMenuProps = {
  orderId: string
  orderNumber: string
  /** Day of the cell the chip sits in. */
  date: string
  timezone: string
  options: CapacityMoveOptions
  /** Carried-over orders sit in today's cell but start earlier: a bay move then lands them on this cell's day. */
  carriedOver?: boolean
  disabled?: boolean
  onMove: (request: CapacityMoveRequest) => void
}

/** Keyboard and touch path to move an order to another bay or day. */
export function CapacityMoveMenu({ orderId, orderNumber, date, timezone, options, carriedOver, disabled, onMove }: CapacityMoveMenuProps) {
  const { t } = useTranslation('workshop')
  const hasTargets = options.bays.length > 0 || options.days.length > 0
  const label = (target: string, laterStartIso: string | undefined) =>
    laterStartIso ? t('capacity.move.laterTarget', { target, time: formatTimeInZone(laterStartIso, timezone) }) : target

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11 shrink-0 md:size-8"
          disabled={disabled}
          aria-label={t('capacity.move.trigger', { number: orderNumber })}
        >
          <MoreVertical aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {hasTargets ? null : (
          <DropdownMenuLabel className="font-normal text-muted-foreground">{t('capacity.move.noTargets')}</DropdownMenuLabel>
        )}
        {options.bays.length > 0 ? <DropdownMenuLabel>{t('capacity.move.toBay')}</DropdownMenuLabel> : null}
        {options.bays.map((bay) => (
          <DropdownMenuItem
            key={bay.bayId}
            className="min-h-11 md:min-h-0"
            onSelect={() => onMove({ orderId, bayId: bay.bayId, targetDate: carriedOver ? date : undefined, startIso: bay.laterStartIso })}
          >
            {label(bay.name, bay.laterStartIso)}
          </DropdownMenuItem>
        ))}
        {options.bays.length > 0 && options.days.length > 0 ? <DropdownMenuSeparator /> : null}
        {options.days.length > 0 ? <DropdownMenuLabel>{t('capacity.move.toDay')}</DropdownMenuLabel> : null}
        {options.days.map((day) => (
          <DropdownMenuItem
            key={day.date}
            className="min-h-11 md:min-h-0"
            onSelect={() => onMove({ orderId, targetDate: day.date, startIso: day.laterStartIso })}
          >
            {label(formatDateLabel(day.date, timezone), day.laterStartIso)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
