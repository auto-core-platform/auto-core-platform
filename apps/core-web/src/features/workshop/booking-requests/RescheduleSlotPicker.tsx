import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import type { BookingRequestItem } from '@/api/online-booking'
import { useWorkshopFreeSlots, type FreeSlotSearch } from '@/api/workshop-free-slots'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { hoursToMinutes, formatSlotParts } from '@/features/workshop/planner/free-slots'
import { requestDurationHours, type RescheduleSlot } from './reschedule-slot'

function SlotResults({
  search,
  selected,
  onSelect,
}: {
  search: FreeSlotSearch
  selected: RescheduleSlot | null
  onSelect: (slot: RescheduleSlot) => void
}) {
  const { t } = useTranslation('workshop')
  const slots = useWorkshopFreeSlots(search)
  if (slots.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {t('bookingRequests.slotsError')}
      </p>
    )
  }
  if (!slots.data) return <Skeleton className="h-24 w-full rounded-md" />
  if (slots.data.slots.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('bookingRequests.slotsEmpty')}</p>
  }
  return (
    <ul className="grid gap-2 sm:grid-cols-2" data-testid="booking-request-slots">
      {slots.data.slots.map((slot) => {
        const parts = formatSlotParts(slot, slots.data.timezone)
        const isSelected = selected?.bayId === slot.bayId && selected.startAt === slot.startAt
        return (
          <li key={`${slot.bayId}-${slot.startAt}`}>
            <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border p-2 text-sm has-[:checked]:border-primary">
              <input
                type="radio"
                name="booking-request-slot"
                className="mt-1"
                checked={isSelected}
                onChange={() => onSelect({ bayId: slot.bayId, startAt: slot.startAt, endAt: slot.endAt })}
              />
              <span className="min-w-0 break-words">
                {parts.day} · {parts.time}
                <span className="block text-muted-foreground">{slot.bayName}</span>
              </span>
            </label>
          </li>
        )
      })}
    </ul>
  )
}

/** Free slots of the site like the planner offers them; the advisor changes day or length and picks one. */
export function RescheduleSlotPicker({
  request,
  selected,
  onSelect,
}: {
  request: BookingRequestItem
  selected: RescheduleSlot | null
  onSelect: (slot: RescheduleSlot | null) => void
}) {
  const { t } = useTranslation('workshop')
  const [hours, setHours] = useState(requestDurationHours(request))
  const [fromDate, setFromDate] = useState('')
  const [search, setSearch] = useState<FreeSlotSearch | null>(() => ({
    durationMinutes: hoursToMinutes(requestDurationHours(request)) ?? 60,
  }))
  const minutes = hoursToMinutes(hours)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (minutes === null) return
    onSelect(null)
    setSearch({ durationMinutes: minutes, ...(fromDate ? { fromDate } : {}) })
  }

  return (
    <form className="space-y-3" data-testid="booking-request-reschedule" onSubmit={submit}>
      <div className="flex items-center gap-1">
        <p className="text-sm font-medium">{t('bookingRequests.slotsTitle')}</p>
        <InfoHint label={t('bookingRequests.slotsHintLabel')}>{t('bookingRequests.slotsHint')}</InfoHint>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label htmlFor="booking-request-hours">{t('bookingRequests.slotsHours')}</Label>
          <Input
            id="booking-request-hours"
            inputMode="decimal"
            className="max-md:min-h-11"
            value={hours}
            aria-invalid={minutes === null}
            onChange={(event) => setHours(event.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="booking-request-from">{t('bookingRequests.slotsFrom')}</Label>
          <Input
            id="booking-request-from"
            type="date"
            className="max-md:min-h-11"
            value={fromDate}
            onChange={(event) => setFromDate(event.target.value)}
          />
        </div>
      </div>
      <Button type="submit" variant="outline" className="max-md:min-h-11" disabled={minutes === null}>
        {t('bookingRequests.slotsSearch')}
      </Button>
      {search ? <SlotResults search={search} selected={selected} onSelect={onSelect} /> : null}
    </form>
  )
}
