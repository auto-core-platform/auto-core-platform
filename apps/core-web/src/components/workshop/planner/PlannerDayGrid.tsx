import * as React from 'react'
import type { TFunction } from 'i18next'
import type { components } from '@/api/generated/openapi'
import { useTranslation } from 'react-i18next'
import { useDroppable } from '@dnd-kit/core'
import type { PlannerBooking } from '@/api/workshop'
import type { EffectiveHours, PlannerSlot } from '@/features/workshop/planner/planner-hours'
import { buildDayWindow, closingTimeOf, bookingHoursConflict, type HoursConflict } from '@/features/workshop/planner/planner-hours'
import { isPastPlannerSlot } from '@/features/workshop/planner/planner-past'
import { bayKindLabel, plannerBayLabel, useBayKindLabels, type PlannerBayLike } from '@/features/workshop/planner/planner-bay-label'
import { PlannerBookingBlock } from './PlannerBookingBlock'
import { PlannerExtendMenu } from './PlannerExtendMenu'
import { PlannerExtendContext, hasExtendTrigger, type TimeAxis } from './planner-extend'
import { PlannerOnlineRequestBlock } from './PlannerOnlineRequestBlock'

type PlannerOnlineRequest = components['schemas']['PlannerOnlineRequestDto']

/** What takes up time on a bay row: an order, or a time an online request holds. */
type DayEntry = { bayId?: string | null; startAt: string; endAt: string; minWidth: number } & (
  | { booking: PlannerBooking; request?: undefined }
  | { request: PlannerOnlineRequest; booking?: undefined }
)

type PlannerDayGridProps = {
  bays: PlannerBayLike[]
  date: string
  timezone: string
  slots: PlannerSlot[]
  hours: EffectiveHours
  bookings: PlannerBooking[]
  onSlotClick: (bayId: string, startIso: string) => void
  onlineRequests?: PlannerOnlineRequest[]
  /** Injectable clock for tests; defaults to the current time. */
  now?: Date
}

const BAY_LABEL_WIDTH = 140
const SLOT_MIN_WIDTH = 48
const CARD_MIN_WIDTH = 120
// Room for the full shelf and the Dringend marker on one line (AUT-1124).
const TYRE_CARD_MIN_WIDTH = 272
// The extend trigger's 44px column next to the card header (AUT-2073); tyre cards already fit it.
const EXTEND_TRIGGER_WIDTH = 44
const TIMELINE_MIN_WIDTH = 480
const LANE_HEIGHT_REM = 7

function cardMinWidth(booking: PlannerBooking, canExtend: boolean) {
  if (booking.tyreSets?.length) return TYRE_CARD_MIN_WIDTH
  return canExtend && hasExtendTrigger(booking) ? CARD_MIN_WIDTH + EXTEND_TRIGGER_WIDTH : CARD_MIN_WIDTH
}

function dayEntries(bookings: PlannerBooking[], requests: PlannerOnlineRequest[], canExtend: boolean): DayEntry[] {
  return [
    ...bookings.map((booking) => ({
      booking,
      bayId: booking.bayId,
      startAt: booking.scheduledStartAt,
      endAt: booking.scheduledEndAt,
      minWidth: cardMinWidth(booking, canExtend),
    })),
    ...requests.map((request) => ({
      request,
      bayId: request.bayId,
      startAt: request.start,
      endAt: request.end,
      minWidth: CARD_MIN_WIDTH,
    })),
  ]
}

function buildDayTimeline(
  slots: PlannerSlot[],
  entries: DayEntry[],
  { start, end }: ReturnType<typeof buildDayWindow>,
) {
  const first = start.getTime()
  const last = end.getTime()
  const slotSpans = slots.map((slot) => ({ start: slot.start.getTime(), end: slot.end.getTime() }))
  const entrySpans = entries.map((entry) => {
    // Keep orders outside opening hours visible at the nearest edge.
    const start = Math.min(last - 1, Math.max(first, Date.parse(entry.startAt)))
    const end = Math.min(last, Math.max(start + 1, Date.parse(entry.endAt)))
    return { entry, start, end }
  })

  const minimumWidthsByEnd = new Map<number, Array<{ start: number; width: number }>>([
    [first, []],
    [last, []],
  ])
  for (const span of [
    ...slotSpans.map((slot) => ({ ...slot, width: SLOT_MIN_WIDTH })),
    ...entrySpans.map(({ entry, start, end }) => ({ start, end, width: entry.minWidth })),
  ]) {
    if (!minimumWidthsByEnd.has(span.start)) minimumWidthsByEnd.set(span.start, [])
    const endingHere = minimumWidthsByEnd.get(span.end) ?? []
    endingHere.push(span)
    minimumWidthsByEnd.set(span.end, endingHere)
  }

  // Widen the time axis where short cards need room so adjacent bookings can share a lane.
  const offsets = new Map<number, number>()
  const pixelsPerMs = TIMELINE_MIN_WIDTH / (last - first)
  let previous = first
  let width = 0
  for (const time of [...minimumWidthsByEnd.keys()].sort((a, b) => a - b)) {
    width += (time - previous) * pixelsPerMs
    for (const span of minimumWidthsByEnd.get(time)!) {
      width = Math.max(width, offsets.get(span.start)! + span.width)
    }
    offsets.set(time, width)
    previous = time
  }

  const slotColumns = slotSpans.map((slot) => {
    const width = offsets.get(slot.end)! - offsets.get(slot.start)!
    return `minmax(${width}px, ${width}fr)`
  }).join(' ')
  const positioned = entrySpans.map((span) => ({
    ...span,
    left: offsets.get(span.start)! / width * 100,
    width: (offsets.get(span.end)! - offsets.get(span.start)!) / width * 100,
  }))

  const axis = [...offsets].map(([time, offset]) => ({ time, at: offset / width }))

  return { slotColumns, width, positioned, axis }
}

type PositionedEntry = ReturnType<typeof buildDayTimeline>['positioned'][number]

function DayBookingLanes({
  entries,
  dayEnd,
  conflictOf,
  timezone,
  date,
  axis,
}: {
  entries: PositionedEntry[]
  axis: TimeAxis
  date: string
  dayEnd: Date | null
  timezone: string
  conflictOf: (booking: PlannerBooking) => HoursConflict | null
}) {
  const laneEnds: number[] = []
  const entriesWithLanes = [...entries]
    .sort((a, b) => a.start - b.start)
    .map((span) => {
      const availableLane = laneEnds.findIndex((laneEnd) => laneEnd <= span.start)
      const lane = availableLane === -1 ? laneEnds.length : availableLane
      laneEnds[lane] = span.end
      return { ...span, lane }
    })

  return (
    <div
      data-planner-lane
      className="pointer-events-none relative"
      style={{ height: `${Math.max(1, laneEnds.length) * LANE_HEIGHT_REM}rem` }}
    >
      {entriesWithLanes.map(({ entry, left, width, lane }) => {
        const position = { left: `${left}%`, width: `${width}%`, top: `${lane * LANE_HEIGHT_REM + 0.25}rem` }
        if (entry.request) {
          return (
            <PlannerOnlineRequestBlock
              key={entry.request.requestId}
              request={entry.request}
              timezone={timezone}
              style={position}
              className="absolute h-26"
            />
          )
        }
        const { booking } = entry
        return (
          <React.Fragment key={booking.orderId}>
            <PlannerBookingBlock booking={booking} conflict={conflictOf(booking)} style={position} timezone={timezone} date={date} />
            <PlannerExtendMenu booking={booking} dayEnd={dayEnd} style={position} timezone={timezone} axis={axis} />
          </React.Fragment>
        )
      })}
    </div>
  )
}

function slotDroppableId(bayId: string, startIso: string) {
  return `planner-slot-${bayId}__${startIso}`
}

function slotAriaLabel(t: TFunction<'workshop'>, slot: PlannerSlot, isPast: boolean): string {
  if (slot.isBreak) return t('planner.grid.breakSlot', { label: slot.label })
  return isPast ? t('planner.grid.pastSlot', { label: slot.label }) : t('planner.grid.bookSlot', { label: slot.label })
}

function DroppableSlot({
  bayId,
  slot,
  isPast,
  isInactiveBay,
  onSlotClick,
}: {
  bayId: string
  slot: PlannerSlot
  isPast: boolean
  /** Deactivated bay: no new bookings and no drops. */
  isInactiveBay: boolean
  onSlotClick: (bayId: string, startIso: string) => void
}) {
  const { t } = useTranslation('workshop')
  const startIso = slot.start.toISOString()
  const droppableId = slotDroppableId(bayId, startIso)
  const isBlocked = isPast || isInactiveBay || slot.isBreak
  const { isOver, setNodeRef } = useDroppable({ id: droppableId, disabled: isBlocked })

  return (
    <button
      type="button"
      ref={setNodeRef}
      data-testid={droppableId}
      data-past={isPast ? 'true' : undefined}
      data-break={slot.isBreak ? 'true' : undefined}
      disabled={isBlocked}
      className={`h-full border-r border-border transition-colors disabled:cursor-not-allowed ${
        isBlocked ? 'bg-muted' : isOver ? 'bg-border' : 'bg-card hover:bg-muted/50'
      }`}
      onClick={() => onSlotClick(bayId, startIso)}
      aria-label={slotAriaLabel(t, slot, isPast)}
    />
  )
}

export function PlannerDayGrid({
  bays,
  date,
  timezone,
  slots,
  hours,
  bookings,
  onSlotClick,
  onlineRequests = [],
  now = new Date(),
}: PlannerDayGridProps) {
  const { t } = useTranslation('workshop')
  const bayKindLabels = useBayKindLabels()
  const dayWindow = buildDayWindow(hours, timezone, date)
  const closingTime = closingTimeOf(hours, dayWindow)
  const conflictOf = (booking: PlannerBooking) => bookingHoursConflict(booking, hours, timezone, date, now)
  const canExtend = React.useContext(PlannerExtendContext) !== undefined
  const { width, slotColumns, positioned, axis } = buildDayTimeline(slots, dayEntries(bookings, onlineRequests, canExtend), dayWindow)
  const rows = bays.map((bay) => ({
    ...bay,
    label: plannerBayLabel(bay, t('planner.grid.inactiveBay'), bayKindLabel(bay, bayKindLabels)),
    entries: positioned.filter(({ entry }) => entry.bayId === bay.id),
  }))

  if (slots.length === 0) {
    return (
      <div className="space-y-3">
        {rows.map((bay) => (
          <div key={bay.id} className="rounded-lg border border-border bg-muted/50 p-3">
            <p className="text-sm font-semibold text-foreground mb-2">{bay.label}</p>
            <div className="overflow-x-auto rounded-md border border-dashed border-border bg-card">
              <div style={{ minWidth: width }}>
                <DayBookingLanes entries={bay.entries} dayEnd={closingTime} conflictOf={conflictOf} timezone={timezone} date={date} axis={axis} />
              </div>
            </div>
          </div>
        ))}
      </div>
    )
  }

  return (
    <div data-testid="planner-grid-scroll" className="isolate overflow-x-auto lg:max-h-[75vh] rounded-lg border border-border bg-card">
      <div
        className="grid"
        style={{
          minWidth: BAY_LABEL_WIDTH + width,
          gridTemplateColumns: `${BAY_LABEL_WIDTH}px ${slotColumns}`,
        }}
      >
        <div className="sticky top-0 left-0 z-50 border-b border-border bg-muted px-3 py-2 text-xs font-medium text-muted-foreground">
          {t('planner.grid.bay')}
        </div>
        {slots.map((slot) => (
          <div
            key={slot.start.toISOString()}
            className="sticky top-0 z-40 border-b border-l border-border bg-muted px-1 py-2 text-center text-xs font-medium text-muted-foreground"
          >
            {slot.label}
          </div>
        ))}

        {rows.map((bay) => (
          <React.Fragment key={bay.id}>
            <div className="sticky left-0 z-30 border-b border-border bg-card px-3 py-2 text-sm font-semibold text-foreground">
              {bay.label}
            </div>
            <div className="relative col-start-2 col-end-[-1] border-b border-border">
              <div className="absolute inset-0 grid" style={{ gridTemplateColumns: slotColumns }}>
                {slots.map((slot) => (
                  <DroppableSlot
                    key={slot.start.toISOString()}
                    bayId={bay.id}
                    slot={slot}
                    isPast={isPastPlannerSlot(slot.start, now)}
                    isInactiveBay={bay.isActive === false}
                    onSlotClick={onSlotClick}
                  />
                ))}
              </div>
              <DayBookingLanes entries={bay.entries} dayEnd={closingTime} conflictOf={conflictOf} timezone={timezone} date={date} axis={axis} />
            </div>
          </React.Fragment>
        ))}
      </div>
    </div>
  )
}
