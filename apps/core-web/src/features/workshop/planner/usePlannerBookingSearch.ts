import { useMemo, useState } from 'react'
import { usePlannerAppointmentSearch, type PlannerBooking, type PlannerSearchHit } from '@/api/workshop'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { findPlannerBookingMatches } from './planner-booking-search'
import { formatLocalDate } from './planner-time'

type Options = {
  bookings: PlannerBooking[]
  /** The range the planner shows. */
  range: { from: string; to: string }
  anchorDate: string
  timezone: string
}

/** AUT-4142: the planner search over the shown cards and all other appointments, with the jump to one of them. */
export function usePlannerBookingSearch({ bookings, range, anchorDate, timezone }: Options) {
  const [query, setQueryText] = useState('')
  const [jump, setJump] = useState<{ orderId: string; date: string } | null>(null)
  const trimmed = query.trim()
  const debounced = useDebouncedValue(trimmed, 250)
  const { data, isError } = usePlannerAppointmentSearch(debounced, range.from, range.to)
  // An answer for an earlier text would list appointments that do not match what is typed now.
  const answer = debounced === trimmed && trimmed.length >= 2 ? data : undefined

  const matchIds = useMemo(
    () => findPlannerBookingMatches(bookings, query, answer?.visibleOrderIds).map((booking) => booking.orderId),
    [bookings, query, answer],
  )
  const hits = useMemo(
    () => (answer?.hits ?? []).filter((hit) => !matchIds.includes(hit.orderId)),
    [answer, matchIds],
  )
  // Only the chosen card is marked after a jump, so it is never folded behind other matches.
  const focusId = jump?.date === anchorDate ? jump.orderId : undefined
  const highlighted = useMemo(() => new Set(focusId ? [focusId] : matchIds), [focusId, matchIds])
  const scrollId = focusId ?? matchIds[0]

  return {
    query,
    setQuery: (value: string) => {
      setQueryText(value)
      setJump(null)
    },
    matchCount: matchIds.length,
    hits,
    hasMore: answer?.hasMore ?? false,
    failed: isError && trimmed.length >= 2,
    pending: trimmed.length >= 2 && !answer && !isError,
    highlighted,
    /** Set once the card to scroll to is loaded. */
    scrollId: bookings.some((booking) => booking.orderId === scrollId) ? scrollId : undefined,
    jumpTo: (hit: PlannerSearchHit) =>
      setJump({ orderId: hit.orderId, date: formatLocalDate(new Date(hit.scheduledStartAt), timezone) }),
  }
}

export type PlannerBookingSearchState = ReturnType<typeof usePlannerBookingSearch>
