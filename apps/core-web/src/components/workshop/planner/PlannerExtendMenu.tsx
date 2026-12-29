import * as React from 'react'
import { Clock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { PlannerBooking } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { PlannerEndTimeDialog } from './PlannerEndTimeDialog'
import { PlannerResizeHandle } from './PlannerResizeHandle'
import {
  DURATION_STEP_MINUTES,
  PlannerExtendContext,
  endProblem,
  extendBaseIso,
  extendEndByMinutes,
  hasExtendTrigger,
  mayShorten,
} from './planner-extend'

const STEPS = [
  { key: 'plus30', minutes: 30 },
  { key: 'plus60', minutes: 60 },
] as const

/** A running order that needs another day (AUT-2410): its end moves 24 h on; the server checks following bookings. */
const DAY_MINUTES = 24 * 60

/** Why "−30 Min" is off; null while it can be used. */
function shortenBlocker(booking: PlannerBooking, endIso: string): 'running' | 'minimum' | null {
  if (!mayShorten(booking)) return 'running'
  return endProblem(booking, endIso) === 'tooShort' ? 'minimum' : null
}

/** Changes a booking's end in place (SCHEDULED, INTAKE and running orders): menu and, on desktop, the right edge. */
export function PlannerExtendMenu({
  booking,
  dayEnd,
  style,
  timezone,
}: {
  booking: PlannerBooking
  dayEnd: Date | null
  style: React.CSSProperties
  timezone: string
}) {
  const { t } = useTranslation('workshop')
  const extend = React.useContext(PlannerExtendContext)
  const [choosingEnd, setChoosingEnd] = React.useState(false)
  if (!extend || !hasExtendTrigger(booking)) {
    return null
  }
  const shorterEnd = extendEndByMinutes(booking.scheduledEndAt, -DURATION_STEP_MINUTES)
  const blocker = shortenBlocker(booking, shorterEnd)
  // Only a card whose right edge is its real end on this day can be dragged.
  const edgeIsEnd =
    booking.occupancyKind === 'BOOKING' && (dayEnd === null || Date.parse(booking.scheduledEndAt) <= dayEnd.getTime())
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
        <DropdownMenuLabel>{t('planner.extend.title')}</DropdownMenuLabel>
        <DropdownMenuItem className="min-h-11" disabled={blocker !== null} onSelect={() => extend(booking, shorterEnd)}>
          {t(blocker ? `planner.extend.minus30_${blocker}` : 'planner.extend.minus30')}
        </DropdownMenuItem>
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
        <DropdownMenuItem className="min-h-11" onSelect={() => setChoosingEnd(true)}>
          {t('planner.extend.chooseEnd')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {edgeIsEnd && <PlannerResizeHandle booking={booking} timezone={timezone} onResize={extend} />}
    {choosingEnd && (
      <PlannerEndTimeDialog
        booking={booking}
        timezone={timezone}
        onClose={() => setChoosingEnd(false)}
        onSave={extend}
      />
    )}
    </div>
  )
}
