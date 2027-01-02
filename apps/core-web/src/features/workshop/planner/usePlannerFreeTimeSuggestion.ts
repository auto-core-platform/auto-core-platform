import { useEffect, useRef } from 'react'
import { useWorkshopFreeSlots, type FreeSlotsResult } from '@/api/workshop-free-slots'
import type { PlannerCreatePrefill } from '@/components/workshop/planner/PlannerCreateSheet'
import { formatLocalDate } from './planner-time'

/** The shortest quick duration: no free gap the advisor could book is skipped. */
const SUGGESTED_MINUTES = 30

type Suggestion = {
  open: boolean
  prefill: PlannerCreatePrefill | null
  bayId: string
  /** Until the site's bays are known, the link's bay may still turn out to be unknown. */
  baysLoading: boolean
  startAt: string
  endAt: string
  setStartAt: (iso: string) => void
  setEndAt: (iso: string) => void
}

/** Nothing typed and still the bay of the link: a suggestion must not overwrite what the advisor chose. */
function isUntouched({ prefill, bayId, startAt, endAt }: Pick<Suggestion, 'prefill' | 'bayId' | 'startAt' | 'endAt'>) {
  return bayId === prefill?.bayId && !startAt && !endAt
}

/** The search walks forward over weeks: only a slot on the wanted day counts. */
function slotOnDay(result: FreeSlotsResult, date: string) {
  return result.slots.find((slot) => formatLocalDate(new Date(slot.startAt), result.timezone) === date)
}

/**
 * A link with day and bay but no time (capacity cell): fills the first free time of that bay on that day, once, and
 * only while the advisor has neither typed a time nor picked another bay. Without a free time the fields stay empty.
 */
export function usePlannerFreeTimeSuggestion({ open, prefill, bayId, baysLoading, startAt, endAt, setStartAt, setEndAt }: Suggestion) {
  // Only while the link's bay is the chosen one: a bay of another site (AUT-3823) is never looked up.
  const date = open && !baysLoading && bayId === prefill?.bayId ? prefill?.suggestDate : undefined
  const { data, isFetching } = useWorkshopFreeSlots(
    date ? { durationMinutes: SUGGESTED_MINUTES, fromDate: date, bayId, orderId: prefill?.orderId } : null,
  )
  const handled = useRef<PlannerCreatePrefill | null>(null)
  const answer = isFetching ? undefined : data

  useEffect(() => {
    if (!date || !answer || handled.current === prefill) return
    handled.current = prefill
    const slot = isUntouched({ prefill, bayId, startAt, endAt }) ? slotOnDay(answer, date) : undefined
    if (!slot) return
    setStartAt(slot.startAt)
    setEndAt(slot.endAt)
  }, [date, answer, prefill, bayId, startAt, endAt, setStartAt, setEndAt])
}
