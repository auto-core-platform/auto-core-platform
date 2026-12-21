import { useEffect, useMemo, useState } from 'react'
import { fetchBookingSlots } from '@/api/public-online-booking'
import type { PublicBookingProfile, PublicBookingSlot } from '@/api/public-online-booking'
import { mergeSlots, slotRange } from './slot-helpers'

export type SlotsState = { status: 'idle' | 'loading' | 'error' } | { status: 'ready'; slots: PublicBookingSlot[] }

/**
 * Free slots of one appointment type for the whole calendar window. The endpoint returns at most 8 days per call,
 * so the window is loaded as 7-day chunks in parallel and merged; the page never pages. `now` is owned by the
 * caller: a new `now` moves the window and so refetches (after a 409 the caller passes a fresh one).
 */
export function useBookingSlots(
  slug: string,
  profile: PublicBookingProfile,
  appointmentTypeId: string | null,
  now: Date,
) {
  const [state, setState] = useState<SlotsState>({ status: 'idle' })
  const [attempt, setAttempt] = useState(0)
  const range = useMemo(
    () => slotRange(now, profile.minLeadHours, profile.maxDaysAhead),
    [now, profile.minLeadHours, profile.maxDaysAhead],
  )

  useEffect(() => {
    if (!appointmentTypeId) return
    const controller = new AbortController()
    setState({ status: 'loading' })
    Promise.all(
      range.chunks.map((chunk) =>
        fetchBookingSlots(slug, { appointmentTypeId, from: chunk.from, to: chunk.to }, controller.signal),
      ),
    ).then(
      (results) => {
        if (!controller.signal.aborted) {
          setState({ status: 'ready', slots: mergeSlots(results.map((result) => result.slots)) })
        }
      },
      () => {
        if (!controller.signal.aborted) setState({ status: 'error' })
      },
    )
    return () => controller.abort()
  }, [slug, appointmentTypeId, range, attempt])

  return {
    state: appointmentTypeId ? state : ({ status: 'idle' } as SlotsState),
    range,
    now,
    retry: () => setAttempt((value) => value + 1),
  }
}
