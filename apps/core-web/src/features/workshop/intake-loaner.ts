import { useState } from 'react'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useCreateLoanerBooking, useLoanerAvailability } from '@/api/loaner-vehicles'
import { appointmentWindow, fromLocalDateTimeValue, toLocalDateTimeValue } from '@/features/workshop/intake-commitments'
import { getErrorMessage } from '@/lib/error-utils'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { isLongLoanerPeriod } from '@/pages/workshop/loaner-datetime'
import { useLongPeriodConfirmation } from '@/pages/workshop/use-long-period-confirmation'
import { loanerPeriodForOrder, type LoanerOrderSchedule } from '@/pages/workshop/loaner-order-range'

interface IntakeLoanerSchedule {
  /** Appointment and promised pickup as typed in the dialog (`YYYY-MM-DDTHH:mm` in the shop's zone, or empty). */
  appointment: string
  pickup: string
  /** The appointment the intake takes over; its times apply where the dialog fields are empty. */
  takenOver: LoanerOrderSchedule | null
}

type LoanerRange = { from: string; to: string }

const toIso = (value: string) => fromLocalDateTimeValue(value, DEFAULT_TIME_ZONE)

/** Proposed loan period (dialog values): the one "Ersatzwagen buchen" offers for the order this intake creates. */
export function intakeLoanerProposal({ appointment, pickup, takenOver }: IntakeLoanerSchedule, now: Date): LoanerRange {
  const appointmentIso = toIso(appointment)
  const pickupIso = toIso(pickup)
  const window = appointmentIso ? appointmentWindow(appointmentIso, pickupIso) : {}
  const { from, to } = loanerPeriodForOrder(
    { ...takenOver, ...window, ...(pickupIso ? { pickup_promised_at: pickupIso } : {}) },
    now,
  )
  const value = (date: Date) => toLocalDateTimeValue(date.toISOString(), DEFAULT_TIME_ZONE)
  return { from: value(from), to: value(to) }
}

/** The period as instants, or null while it cannot be booked (incomplete, reversed or already over). */
export function intakeLoanerPeriod(range: LoanerRange, now: Date): LoanerRange | null {
  const from = toIso(range.from)
  const to = toIso(range.to)
  if (!from || !to || new Date(to) <= new Date(from) || new Date(to) <= now) return null
  return { from, to }
}

/** Proposed period with the advisor's changes on top; a half typed date or time blocks it. */
function useIntakeLoanerRange(schedule: IntakeLoanerSchedule) {
  const [now, setNow] = useState(() => new Date())
  const [edited, setEdited] = useState<Partial<LoanerRange>>({})
  const [fromTextInvalid, setFromTextInvalid] = useState(false)
  const [toTextInvalid, setToTextInvalid] = useState(false)
  const range = { ...intakeLoanerProposal(schedule, now), ...edited }
  const period = fromTextInvalid || toTextInvalid ? null : intakeLoanerPeriod(range, now)

  return {
    range,
    period,
    change: (next: Partial<LoanerRange>) => setEdited((current) => ({ ...current, ...next })),
    setFromTextInvalid,
    setToTextInvalid,
    restart: () => {
      setNow(new Date())
      setEdited({})
      setFromTextInvalid(false)
      setToTextInvalid(false)
    },
  }
}

/** State and booking call of the "loaner needed" block in the intake dialog. */
export function useIntakeLoaner(
  { appointment, pickup }: Pick<IntakeLoanerSchedule, 'appointment' | 'pickup'>,
  decision: { takesOver: boolean; order: LoanerOrderSchedule | null },
) {
  const access = useAccess()
  const allowed =
    can(access, 'loaner.booking.create') && can(access, 'loaner.vehicle.availability.read')
  const [requested, setRequested] = useState(false)
  const [vehicleId, setVehicleId] = useState<string | null>(null)
  const takenOver = decision.takesOver ? decision.order : null
  const { restart, period, ...range } = useIntakeLoanerRange({ appointment, pickup, takenOver })
  const availability = useLoanerAvailability(period?.from ?? '', period?.to ?? '', {
    enabled: allowed && requested && period !== null,
  })
  // A car that turns out to be occupied in the changed period is no longer chosen.
  const occupied = availability.data?.data.some((item) => item.vehicle.id === vehicleId && !item.available)
  const selectedId = occupied ? null : vehicleId
  const createBooking = useCreateLoanerBooking()
  const [longConfirmed, setLongConfirmed] = useLongPeriodConfirmation(`${period?.from} ${period?.to}`)
  const long = period !== null && isLongLoanerPeriod(period.from, period.to)

  /** Books the chosen vehicle for the new order; true when none was requested or the booking succeeded. */
  const book = async (workshopOrderId: string, customerId: string, failedMessage: string): Promise<boolean> => {
    if (!allowed || !requested || !selectedId) return true
    if (!period) {
      toast.error(failedMessage)
      return false
    }
    try {
      await createBooking.mutateAsync({
        loanerVehicleId: selectedId,
        customerId,
        workshopOrderId,
        plannedFrom: period.from,
        plannedTo: period.to,
        confirmLongPeriod: long || undefined,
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
      setLongConfirmed(false)
      restart()
      if (!value) setVehicleId(null)
    },
    ...range,
    periodValid: period !== null,
    vehicleId: selectedId,
    setVehicleId,
    availability,
    long,
    longConfirmed,
    setLongConfirmed,
    /** A chosen car whose unusually long loan is not confirmed yet: the order must wait. */
    confirmMissing: requested && selectedId !== null && long && !longConfirmed,
    pending: createBooking.isPending,
    book,
  }
}
