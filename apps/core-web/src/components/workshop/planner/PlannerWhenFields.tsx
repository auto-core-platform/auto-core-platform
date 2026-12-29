import { useSearchParams } from 'react-router-dom'
import { isPlannerDateSearchParam } from '@/features/workshop/planner/planner-anchor-date'
import { PlannerDurationPicker } from '@/components/workshop/planner/PlannerDurationPicker'
import { PlannerSlotSuggestions } from '@/components/workshop/planner/PlannerSlotSuggestions'
import { PlannerTimeFields } from '@/components/workshop/planner/PlannerTimeFields'
import { usePlannerSlotWish } from '@/features/workshop/planner/usePlannerSlotWish'
import type { AppointmentType } from '@/api/online-booking'
import type { components } from '@/api/generated/openapi'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']

type PlannerWhenFieldsProps = {
  selection: {
    types: AppointmentType[]
    typeId: string
    onTypeChange: (type: AppointmentType | null) => void
  }
  scheduledOrderId?: string
  bayId: string
  window: {
    startAt: string
    endAt: string
    openings: WorkshopOpeningHour[]
    holidays: PlannerHoliday[]
    timezone: string
  }
  /** A running order keeps its window (AUT-2521). */
  timeLocked: boolean
  onBayChange: (bayId: string) => void
  onStartChange: (iso: string) => void
  onEndChange: (iso: string) => void
}

/** "When": duration, the next free times for it, then start and end. */
export function PlannerWhenFields({
  selection,
  scheduledOrderId,
  bayId,
  window,
  timeLocked,
  onBayChange,
  onStartChange,
  onEndChange,
}: PlannerWhenFieldsProps) {
  // The day the planner shows; without one in the URL it shows today.
  const [searchParams] = useSearchParams()
  const dateParam = searchParams.get('date')
  const wish = usePlannerSlotWish({
    scheduledOrderId, viewDate: isPlannerDateSearchParam(dateParam) ? dateParam : undefined, selection, window, setStartAt: onStartChange, setEndAt: onEndChange,
  })

  return (
    <>
      <PlannerDurationPicker
        selection={selection}
        scheduledOrderId={scheduledOrderId}
        window={window}
        onEndChange={onEndChange}
        picked={wish.picked}
        onPick={wish.pick}
      />
      <PlannerSlotSuggestions
        search={wish.search}
        selected={{ bayId, startAt: window.startAt }}
        onSelect={(slot) => {
          onBayChange(slot.bayId)
          onStartChange(slot.startAt)
          onEndChange(slot.endAt)
        }}
      />
      <PlannerTimeFields
        timezone={window.timezone}
        startAt={window.startAt}
        endAt={window.endAt}
        disabled={timeLocked}
        defaultDate={wish.defaultDate}
        onStartChange={wish.changeStart}
        onEndChange={onEndChange}
      />
    </>
  )
}
