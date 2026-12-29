import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { useLoanerAvailability, type LoanerBooking, type LoanerVehicle } from '@/api/loaner-vehicles'
import type { LoanerPeriod } from './loaner-datetime'
import { availabilityKind, buildAvailabilityRows, type AvailabilityKind } from './loaner-availability'
import {
  fleetPeriodPhase,
  fleetQuickPeriod,
  LOANER_STATE_SEARCH_PARAM,
  matchesFleetState,
  parseFleetState,
  sortFreeFirst,
  type LoanerFleetState,
  type LoanerQuickPick,
} from './loaner-fleet-finder'

export type LoanerFleetView = 'list' | 'week'

const NO_PERIOD: LoanerPeriod = { from: '', to: '' }

/** The status filter lives in `?state=` (replace, no history spam), so reload and shared links keep it. */
function useFleetStateParam() {
  const [searchParams, setSearchParams] = useSearchParams()
  const setState = (state: LoanerFleetState | null) =>
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (state) next.set(LOANER_STATE_SEARCH_PARAM, state)
        else next.delete(LOANER_STATE_SEARCH_PARAM)
        return next
      },
      { replace: true },
    )
  return [parseFleetState(searchParams.get(LOANER_STATE_SEARCH_PARAM)), setState] as const
}

/** What each vehicle is in the searched period; `kinds` is null until a valid period has its answer. */
function usePeriodAvailability(period: LoanerPeriod, bookings: LoanerBooking[]) {
  const phase = fleetPeriodPhase(period)
  const enabled = phase === 'valid'
  const from = enabled ? new Date(period.from).toISOString() : ''
  const to = enabled ? new Date(period.to).toISOString() : ''
  const { data, isLoading, isError } = useLoanerAvailability(from, to, { enabled })

  const kinds = useMemo(() => {
    if (!enabled || !data) return null
    const rows = buildAvailabilityRows(data, bookings, { from: new Date(from), to: new Date(to) })
    return new Map<string, AvailabilityKind>(
      rows.map(({ item, blocker, asOf }) => [item.vehicle.id, availabilityKind(item, blocker, asOf)]),
    )
  }, [enabled, data, bookings, from, to])

  const orderNumbers = useMemo(
    () => new Map((data?.data ?? []).map((item) => [item.vehicle.id, item.openOrderNumber])),
    [data],
  )

  return { phase, kinds, orderNumbers, loading: enabled && isLoading, failed: enabled && isError }
}

const NO_BOOKINGS: LoanerBooking[] = []

export type BookingsPhase = 'known' | 'loading' | 'failed'

/** Without an answer the bookings are unknown, which is not the same as "no bookings". */
function bookingsPhaseOf(bookings: LoanerBooking[] | undefined, failed: boolean): BookingsPhase {
  if (bookings) return 'known'
  return failed ? 'failed' : 'loading'
}

/** A filter that cannot be judged yet must not answer "no vehicles" (or a wrong list). */
function isFilterUnresolved(state: LoanerFleetState | null, bookingsPhase: BookingsPhase, awaitingPeriod: boolean) {
  if (state === null || state === 'workshop') return false
  return bookingsPhase !== 'known' || (state === 'free' && awaitingPeriod)
}

/** "Which car is free from … to …": the period, the status filter and the list or week view of the fleet. */
export function useLoanerFleetFinder<TRow extends { id: string }>(
  rows: TRow[],
  fleet: LoanerVehicle[] | undefined,
  loadedBookings: LoanerBooking[] | undefined,
  bookingsFailed: boolean,
  arrangeList: (rows: TRow[]) => TRow[],
) {
  const bookings = loadedBookings ?? NO_BOOKINGS
  const bookingsPhase = bookingsPhaseOf(loadedBookings, bookingsFailed)
  const [period, setPeriod] = useState<LoanerPeriod>(NO_PERIOD)
  const [quickPick, setQuickPick] = useState<LoanerQuickPick | null>(null)
  const [view, setView] = useState<LoanerFleetView>('list')
  const [state, setState] = useFleetStateParam()
  const shown = view === 'list' ? arrangeList(rows) : rows
  const availability = usePeriodAvailability(period, bookings)
  const { kinds, phase } = availability

  const freeIds = kinds
    ? new Set([...kinds].filter(([, kind]) => kind === 'free').map(([vehicleId]) => vehicleId))
    : null
  const unresolved = isFilterUnresolved(state, bookingsPhase, phase === 'valid' && !freeIds)
  const vehiclesById = new Map((fleet ?? []).map((vehicle) => [vehicle.id, vehicle]))
  const filtered = state
    ? shown.filter((row) => {
        const vehicle = vehiclesById.get(row.id)
        return vehicle ? matchesFleetState(state, vehicle, bookings, freeIds) : false
      })
    : shown

  return {
    ...availability,
    period,
    /** The searched period once it is valid: what a new booking is prefilled with. */
    bookingRange: phase === 'valid' ? period : undefined,
    quickPick,
    view,
    state,
    bookingsPhase,
    /** The status filter waits for bookings or availability: show neither list nor week. */
    unresolved,
    rows: freeIds ? sortFreeFirst(filtered, freeIds) : filtered,
    filteredOut: state !== null && filtered.length === 0 && shown.length > 0,
    setView,
    setState,
    setFrom: (from: string) => {
      setQuickPick(null)
      setPeriod((current) => ({ ...current, from }))
    },
    setTo: (to: string) => {
      setQuickPick(null)
      setPeriod((current) => ({ ...current, to }))
    },
    pick: (kind: LoanerQuickPick) => {
      setQuickPick(kind)
      setPeriod(fleetQuickPeriod(kind))
    },
    reset: () => {
      setQuickPick(null)
      setPeriod(NO_PERIOD)
    },
  }
}

export type LoanerFleetFinder = ReturnType<typeof useLoanerFleetFinder>
