import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useCreateLoanerBooking, useLoanerAvailability } from '@/api/loaner-vehicles'
import { getErrorMessage } from '@/lib/error-utils'

/** Loan window offered at intake: now until the end of the local day (same-day return). */
export function intakeLoanerWindow(now: Date): { from: string; to: string } {
  const end = new Date(now)
  end.setHours(23, 59, 0, 0)
  return { from: now.toISOString(), to: end.toISOString() }
}

/** State and booking call of the "loaner needed" block in the intake dialog. */
export function useIntakeLoaner(customerId: string) {
  const access = useAccess()
  const allowed =
    can(access, 'loaner.booking.create') && can(access, 'loaner.vehicle.availability.read')
  const [requested, setRequested] = useState(false)
  const [vehicleId, setVehicleId] = useState<string | null>(null)
  const window = useMemo(() => intakeLoanerWindow(new Date()), [])
  const availability = useLoanerAvailability(window.from, window.to, { enabled: allowed && requested })
  const createBooking = useCreateLoanerBooking()

  /** Books the chosen vehicle for the new order; true when none was requested or the booking succeeded. */
  const book = async (workshopOrderId: string, failedMessage: string): Promise<boolean> => {
    if (!allowed || !requested || !vehicleId) return true
    try {
      await createBooking.mutateAsync({
        loanerVehicleId: vehicleId,
        customerId,
        workshopOrderId,
        plannedFrom: window.from,
        plannedTo: window.to,
      })
      return true
    } catch (error) {
      toast.error(getErrorMessage(error, failedMessage))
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
    pending: createBooking.isPending,
    book,
  }
}
