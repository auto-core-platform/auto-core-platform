import { useCallback, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { LOANER_VEHICLE_SEARCH_PARAM } from '@/features/actions/loaner-actions'

/**
 * The selected loaner vehicle lives in `?vehicle=` (replace, no history spam), so reload, back and shared links keep it.
 * `bookingsCardRef` is a callback ref for the bookings card (remounted per vehicle): it scrolls into view, and takes focus after a click.
 */
export function useLoanerSelectedVehicle() {
  const [searchParams, setSearchParams] = useSearchParams()
  const selectedVehicleId = searchParams.get(LOANER_VEHICLE_SEARCH_PARAM)
  const focusPending = useRef(false)

  const selectVehicle = useCallback(
    (vehicleId: string | null, options?: { toggle?: boolean }) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current)
          if (vehicleId && !(options?.toggle && current.get(LOANER_VEHICLE_SEARCH_PARAM) === vehicleId)) {
            next.set(LOANER_VEHICLE_SEARCH_PARAM, vehicleId)
            focusPending.current = true
          } else {
            next.delete(LOANER_VEHICLE_SEARCH_PARAM)
          }
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  const bookingsCardRef = useCallback((element: HTMLDivElement | null) => {
    if (!element) return
    element.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
    if (focusPending.current) {
      focusPending.current = false
      element.focus({ preventScroll: true })
    }
  }, [])

  return { selectedVehicleId, selectVehicle, bookingsCardRef }
}
