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
import { extendEndByMinutes } from '@/pages/workshop/workshop-schedule-date'
import { PlannerExtendContext } from './planner-extend'

const EXTENDABLE_STATUSES = ['SCHEDULED', 'INTAKE', 'IN_PROGRESS']
const STEPS = [
  { key: 'plus30', minutes: 30 },
  { key: 'plus60', minutes: 60 },
] as const

/** Lengthens a booking's end in place (SCHEDULED, INTAKE and running orders); the server checks following bookings. */
export function PlannerExtendMenu({
  booking,
  dayEnd,
  style,
}: {
  booking: PlannerBooking
  dayEnd: Date
  style: React.CSSProperties
}) {
  const { t } = useTranslation('workshop')
  const extend = React.useContext(PlannerExtendContext)
  if (!extend || booking.occupancyKind !== 'BOOKING' || !EXTENDABLE_STATUSES.includes(booking.status)) {
    return null
  }
  const canReachClose = Date.parse(booking.scheduledEndAt) < dayEnd.getTime()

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
            onSelect={() => extend(booking, extendEndByMinutes(booking.scheduledEndAt, minutes))}
          >
            {t(`planner.extend.${key}`)}
          </DropdownMenuItem>
        ))}
        {canReachClose && (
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
