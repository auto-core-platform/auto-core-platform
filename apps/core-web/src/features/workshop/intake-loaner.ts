import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useCreateLoanerBooking, useLoanerAvailability } from '@/api/loaner-vehicles'
import { fromLocalDateTimeValue } from '@/features/workshop/intake-commitments'
import { getErrorMessage } from '@/lib/error-utils'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'

const MIN_WINDOW_MS = 60 * 60 * 1000

/** Loan window offered at intake: now until the end of the pickup day (else today), at least one hour long. */
export function intakeLoanerWindow(now: Date, pickup?: string | null): { from: string; to: string } {
  const promised = pickup ? new Date(pickup) : now
  const end = new Date(promised > now ? promised : now)
  end.setHours(23, 59, 0, 0)
  if (end.getTime() - now.getTime() < MIN_WINDOW_MS) end.setTime(now.getTime() + MIN_WINDOW_MS)
  return { from: now.toISOString(), to: end.toISOString() }
}

/** State and booking call of the "loaner needed" block in the intake dialog. */
export function useIntakeLoaner(pickup = '') {
  const pickupIso = pickup ? fromLocalDateTimeValue(pickup, DEFAULT_TIME_ZONE) : null
  const access = useAccess()
  const allowed =
    can(access, 'loaner.booking.create') && can(access, 'loaner.vehicle.availability.read')
  const [requested, setRequested] = useState(false)
  const [pickedId, setVehicleId] = useState<string | null>(null)
  const availabilityWindow = useMemo(() => intakeLoanerWindow(new Date(), pickupIso), [pickupIso])
  const untilPickup = new Date(availabilityWindow.to).toDateString() !== new Date(availabilityWindow.from).toDateString()
  const availability = useLoanerAvailability(availabilityWindow.from, availabilityWindow.to, { enabled: allowed && requested })
  // A moved pickup changes the window: a pick only counts while that window lists the car as free (AUT-3910).
  const vehicleId = availability.data?.data.some((item) => item.available && item.vehicle.id === pickedId) ? pickedId : null
  const checking = allowed && requested && pickedId !== null && availability.isLoading
  const createBooking = useCreateLoanerBooking()

  /** Books the chosen vehicle for the new order; true when none was requested or the booking succeeded. */
  const book = async (workshopOrderId: string, customerId: string, failedMessage: string): Promise<boolean> => {
    if (!allowed || !requested || !vehicleId) return true
    const bookingWindow = intakeLoanerWindow(new Date(), pickupIso)
    try {
      await createBooking.mutateAsync({
        loanerVehicleId: vehicleId,
        customerId,
        workshopOrderId,
        plannedFrom: bookingWindow.from,
        plannedTo: bookingWindow.to,
      })
      return true
    } catch (error) {
      toast.error(failedMessage, { description: getErrorMessage(error) })
      return false
    }
  }

  return {
    allowed,
    requested,
    setRequested: (value: boolean) => {
      setRequested(value)
      if (!value) setVehicleId(null)
    },
    vehicleId,
    setVehicleId,
    availability,
    untilPickup,
    checking,
    pending: createBooking.isPending,
    book,
  }
}
