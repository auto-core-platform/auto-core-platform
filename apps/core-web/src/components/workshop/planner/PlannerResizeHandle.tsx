import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { PlannerBooking } from '@/api/workshop'
import { formatTimeInZone } from '@/lib/format'
import { resizedEndIso, shiftedTime, type PlannerExtendHandler, type TimeAxis } from './planner-extend'

/** Below this the pointer counts as not moved: a click saves nothing. */
const MIN_DRAG_PX = 4

/** Desktop: drag the card's right edge to change the end. Keyboard and touch use the "Dauer ändern" menu. */
export function PlannerResizeHandle({
  booking,
  axis,
  timezone,
  onResize,
}: {
  booking: PlannerBooking
  axis: TimeAxis
  timezone: string
  onResize: PlannerExtendHandler
}) {
  const { t } = useTranslation('workshop')
  const [drag, setDrag] = React.useState<{ pressX: number; endIso: string | null } | null>(null)

  /** Measured from the press, so where the handle was grabbed does not shift the end. */
  const endAt = (event: React.PointerEvent, pressX: number) => {
    const moved = event.clientX - pressX
    const lane = event.currentTarget.closest('[data-planner-lane]')?.getBoundingClientRect()
    if (!lane?.width || Math.abs(moved) < MIN_DRAG_PX) return null
    return resizedEndIso(booking, shiftedTime(axis, Date.parse(booking.scheduledEndAt), moved / lane.width))
  }

  return (
    <div
      aria-hidden
      data-testid={`planner-resize-${booking.orderId}`}
      className="pointer-events-auto absolute right-0 top-11 z-20 hidden h-11 w-3 cursor-ew-resize touch-none items-center justify-center pointer-fine:lg:flex"
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture?.(event.pointerId)
        setDrag({ pressX: event.clientX, endIso: null })
      }}
      onPointerMove={(event) => {
        if (drag) setDrag({ ...drag, endIso: endAt(event, drag.pressX) })
      }}
      onPointerUp={(event) => {
        if (!drag) return
        const endIso = endAt(event, drag.pressX)
        setDrag(null)
        if (endIso) onResize(booking, endIso)
      }}
      onPointerCancel={() => setDrag(null)}
    >
      <span className="h-6 w-1 rounded-full bg-muted-foreground/60" />
      {drag?.endIso && (
        <span className="pointer-events-none absolute right-0 top-full whitespace-nowrap rounded-md border border-border bg-popover px-2 py-1 text-xs font-medium text-popover-foreground shadow-sm">
          {t('planner.extend.until', { time: formatTimeInZone(drag.endIso, timezone) })}
        </span>
      )}
    </div>
  )
}
