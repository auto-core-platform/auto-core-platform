import { useEffect, useState } from 'react'
import type { FreeSlotSearch } from '@/api/workshop-free-slots'
import type { AppointmentType } from '@/api/online-booking'
import type { components } from '@/api/generated/openapi'
import { endAfterMinutes, endForPreset, type PlannerDurationPreset } from './planner-duration'
import { formatLocalDate, parseHhMm } from './planner-time'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']

const SUGGESTION_COUNT = 3
/** Limits of the slot search API. */
const MIN_MINUTES = 15
const MAX_MINUTES = 12 * 60

type SlotWish = {
  open: boolean
  /** Set while an existing order is scheduled: no view day and no suggestions then. */
  scheduledOrderId?: string
  viewDate?: string
  selection: { types: AppointmentType[]; typeId: string }
  window: {
    startAt: string
    endAt: string
    openings: WorkshopOpeningHour[]
    holidays: PlannerHoliday[]
    timezone: string
  }
  setStartAt: (iso: string) => void
  setEndAt: (iso: string) => void
}

/** Working minutes (without the break) of the longest weekday: what "whole day" searches for. */
function longestWorkdayMinutes(openings: WorkshopOpeningHour[]): number {
  const minutes = (time: string) => {
    const { hour, minute } = parseHhMm(time)
    return hour * 60 + minute
  }
  const span = (from?: string | null, to?: string | null) => (from && to ? minutes(to) - minutes(from) : 0)
  return Math.max(
    0,
    ...openings.filter((row) => !row.isClosed).map((row) => span(row.openTime, row.closeTime) - span(row.breakStart, row.breakEnd)),
  )
}

/**
 * What the advisor asks for on the phone: a duration, chosen before any date, and the day the planner shows.
 * Gives the free slot search for it and the day the empty date fields start with.
 */
export function usePlannerSlotWish({ open, scheduledOrderId, viewDate, selection, window, setStartAt, setEndAt }: SlotWish) {
  const [picked, setPicked] = useState<PlannerDurationPreset | null>(null)
  useEffect(() => {
    if (!open) setPicked(null)
  }, [open])

  const { startAt, endAt, openings, holidays, timezone } = window
  const typeMinutes = selection.types.find((type) => type.id === selection.typeId)?.defaultDurationMinutes
  const presetMinutes = picked === 'day' ? longestWorkdayMinutes(openings) : picked
  const minutes = typeMinutes ?? presetMinutes

  // Never a day in the past; ISO days compare as text.
  const today = formatLocalDate(new Date(), timezone)
  const fromDate = viewDate && viewDate > today ? viewDate : today
  const newOrder = open && !scheduledOrderId

  const search: FreeSlotSearch | null =
    newOrder && minutes
      ? { durationMinutes: Math.min(Math.max(minutes, MIN_MINUTES), MAX_MINUTES), fromDate, limit: SUGGESTION_COUNT, multiDay: true }
      : null

  /** A start typed after the duration gets the matching end; an end that is already there stays. */
  const changeStart = (iso: string) => {
    setStartAt(iso)
    if (endAt || startAt) return
    let end = ''
    if (typeMinutes) end = endAfterMinutes(iso, typeMinutes)
    else if (picked) end = endForPreset(picked, iso, openings, holidays, timezone)
    if (end) setEndAt(end)
  }

  return { picked, pick: setPicked, search, changeStart, defaultDate: newOrder && viewDate ? fromDate : '' }
}
