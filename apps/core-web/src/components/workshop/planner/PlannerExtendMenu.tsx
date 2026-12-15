import * as React from 'react'
import { Clock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { PlannerBooking } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { PlannerExtendContext, extendBaseIso, extendEndByMinutes, hasExtendTrigger } from './planner-extend'

const STEPS = [
  { key: 'plus30', minutes: 30 },
  { key: 'plus60', minutes: 60 },
] as const

/** A running order that needs another day (AUT-2410): its end moves 24 h on; the server checks following bookings. */
const DAY_MINUTES = 24 * 60

/** Lengthens a booking's end in place (SCHEDULED, INTAKE and running orders); the server checks following bookings. */
export function PlannerExtendMenu({
  booking,
  dayEnd,
  style,
}: {
  booking: PlannerBooking
  dayEnd: Date | null
  style: React.CSSProperties
}) {
  const { t } = useTranslation('workshop')
  const extend = React.useContext(PlannerExtendContext)
  if (!extend || !hasExtendTrigger(booking)) {
    return null
  }
  const canReachClose = dayEnd !== null && Date.parse(extendBaseIso(booking)) < dayEnd.getTime()

  return (
    <div className="pointer-events-none absolute z-20 h-22" style={style}>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="pointer-events-auto absolute right-0 top-0 z-20 size-11"
          data-testid={`planner-extend-${booking.orderId}`}
          aria-label={t('planner.extend.trigger', { order: booking.orderNumber })}
        >
          <Clock className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {STEPS.map(({ key, minutes }) => (
          <DropdownMenuItem
            key={key}
            className="min-h-11"
            onSelect={() => extend(booking, extendEndByMinutes(extendBaseIso(booking), minutes))}
          >
            {t(`planner.extend.${key}`)}
          </DropdownMenuItem>
        ))}
        {booking.status === 'IN_PROGRESS' && (
          <DropdownMenuItem
            className="min-h-11"
            onSelect={() => extend(booking, extendEndByMinutes(extendBaseIso(booking), DAY_MINUTES))}
          >
            {t('planner.extend.plusDay')}
          </DropdownMenuItem>
        )}
        {canReachClose && dayEnd && (
          <DropdownMenuItem
            className="min-h-11"
            onSelect={() => extend(booking, dayEnd.toISOString())}
          >
            {t('planner.extend.untilClose')}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
    </div>
  )
}
