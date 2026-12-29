import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { PlannerBooking } from '@/api/workshop'
import { formatTimeInZone } from '@/lib/format'
import { resizedEndIso, type PlannerExtendHandler } from './planner-extend'

/** The time under the pointer, read from the day grid's slot columns; null outside them. */
function timeAt(x: number, y: number): number | null {
  const slot = document.elementsFromPoint(x, y).find((el) => el instanceof HTMLElement && el.dataset.slotStart)
  if (!(slot instanceof HTMLElement)) return null
  const { left, width } = slot.getBoundingClientRect()
  const start = Date.parse(slot.dataset.slotStart!)
  return start + ((x - left) / width) * (Date.parse(slot.dataset.slotEnd!) - start)
}

/** Desktop: drag the card's right edge to change the end. Keyboard and touch use the "Dauer ändern" menu. */
export function PlannerResizeHandle({
  booking,
  timezone,
  onResize,
}: {
  booking: PlannerBooking
  timezone: string
  onResize: PlannerExtendHandler
}) {
  const { t } = useTranslation('workshop')
  const [drag, setDrag] = React.useState<{ endIso: string | null } | null>(null)

  const endAt = (event: React.PointerEvent) => {
    const time = timeAt(event.clientX, event.clientY)
    return time === null ? (drag?.endIso ?? null) : resizedEndIso(booking, time)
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
        setDrag({ endIso: null })
      }}
      onPointerMove={(event) => {
        if (drag) setDrag({ endIso: endAt(event) })
      }}
      onPointerUp={(event) => {
        if (!drag) return
        const endIso = endAt(event)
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
