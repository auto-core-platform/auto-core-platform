import * as React from 'react'
import type { SavedTimes } from '@/components/workshop/planner/planner-reschedule-notice'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useUpdateWorkshopOrder, useWorkshopPlanner } from '@/api/workshop'
import { changedBringPayload } from '@/features/workshop/bring-time/bring-fields'
import {
  checkMoveDay,
  isMoveStartPast,
  isMoveUnchanged,
  moveDayRange,
  moveFieldsFrom,
  moveWindow,
  type MoveAppointmentFields,
  type MoveAppointmentTarget,
  type MoveDayCheck,
  type MoveWindow,
} from '@/features/workshop/reschedule/move-appointment'
import { bayOccupiedMessage } from '@/features/workshop/planner/planner-bay-occupied'
import {
  expectedSlotPayload,
  scheduleChangedMessage,
  slotLabel,
} from '@/features/workshop/planner/planner-schedule-changed'
import { formatDateLabel } from '@/features/workshop/planner/planner-time'
import { formatTimeInZone } from '@/lib/format'
import { getErrorMessage } from '@/lib/error-utils'

type ReasonInput = {
  target: MoveAppointmentTarget
  fields: MoveAppointmentFields
  window: MoveWindow | null
  invalidInput: boolean
  check: MoveDayCheck | null
  loadFailed: boolean
}

/** What the server would refuse on the target day. */
function targetDayReason(check: MoveDayCheck) {
  if (check.closed) return { key: 'moveAppointment.reason.closed' } as const
  if (check.bayUnavailable) return { key: 'moveAppointment.reason.selectBay' } as const
  if (check.bayHeld) return { key: 'moveAppointment.reason.bayHeld' } as const
  if (check.bayOrderNumber) {
    return { key: 'moveAppointment.reason.bayOccupied', orderNumber: check.bayOrderNumber } as const
  }
  return null
}

/** Why the move cannot be sent yet (first fixable reason), as key and values; null when it can. */
function blockedReason({ target, fields, window, invalidInput, check, loadFailed }: ReasonInput) {
  if (!window || invalidInput) return { key: 'moveAppointment.reason.input' } as const
  if (isMoveUnchanged(target, fields, window)) return { key: 'moveAppointment.reason.unchanged' } as const
  if (isMoveStartPast(target, window, new Date())) return { key: 'moveAppointment.reason.past' } as const
  if (loadFailed) return { key: 'moveAppointment.reason.loadFailed' } as const
  return check ? targetDayReason(check) : ({ key: 'moveAppointment.reason.checking' } as const)
}

/** State of the "Termin verschieben" dialog: fields, target-day checks and the server-confirmed save. */
export function useMoveAppointment(input: {
  target: MoveAppointmentTarget
  timezone: string
  onMoved: (window: MoveWindow, saved?: SavedTimes) => void
  /** Someone else changed the appointment: what the dialog shows is outdated. */
  onConflict: () => void
}) {
  const { target, timezone, onMoved, onConflict } = input
  const { t } = useTranslation('workshop')
  const [fields, setFields] = React.useState(() => moveFieldsFrom(target, timezone))
  const [dateInvalid, setDateInvalid] = React.useState(false)
  const [timeInvalid, setTimeInvalid] = React.useState(false)
  const [bringInvalid, setBringInvalid] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const update = useUpdateWorkshopOrder()
  // What the user saw when the dialog opened: a background reload must not become the expected appointment.
  const [seen] = React.useState(() => ({ bayId: target.bayId, startIso: target.startIso, endIso: target.endIso }))

  const window = moveWindow(fields, timezone)
  const range = moveDayRange(window, timezone)
  const planner = useWorkshopPlanner(range.from, range.to)
  // The booked day always lists the booked bay, also a deactivated one: its name stays known on other days.
  const bookedRange = moveDayRange(moveWindow(moveFieldsFrom(target, timezone), timezone), timezone)
  const bookedData = useWorkshopPlanner(bookedRange.from, bookedRange.to).data
  const bookedBay = bookedData?.bays.find((bay) => bay.id === target.bayId)
  const bayRequirement = bookedData?.bookings?.find((booking) => booking.orderId === target.orderId)?.bayRequirement
  const check = planner.data && window ? checkMoveDay(planner.data, target.orderId, fields, window, timezone) : null
  const reason = blockedReason({
    target,
    fields,
    window,
    invalidInput: dateInvalid || timeInvalid || bringInvalid,
    check,
    loadFailed: planner.isError,
  })

  const change = (patch: Partial<MoveAppointmentFields>) => {
    setError(null)
    setFields((current) => ({ ...current, ...patch }))
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (reason || !window) return
    setError(null)
    let saved
    try {
      saved = await update.mutateAsync({
        id: target.orderId,
        bayId: fields.bayId,
        ...(fields.mechanicId !== target.mechanicId && { mechanicId: fields.mechanicId }),
        scheduledStartAt: window.startAt,
        scheduledEndAt: window.endAt,
        ...changedBringPayload(moveFieldsFrom(target, timezone).bring, fields.bring),
        ...expectedSlotPayload(seen),
      })
    } catch (failure: unknown) {
      const changed = scheduleChangedMessage(failure, t, (slot) =>
        slotLabel(slot, { bays: planner.data?.bays, plannerTimezone: timezone }),
      )
      if (changed) {
        // Every retry from this dialog would be refused again.
        toast.error(changed)
        onConflict()
        return
      }
      setError(
        bayOccupiedMessage(failure, t, timezone) ??
          getErrorMessage(failure, t('planner.page.rescheduleFailed')),
      )
      return
    }
    const when = `${formatDateLabel(fields.date, timezone)} ${formatTimeInZone(window.startAt, timezone)}`
    toast.success(t('planner.page.rescheduled', { orderNumber: target.orderNumber, target: when }))
    onMoved(window, saved)
  }

  return {
    fields,
    change,
    setDateInvalid,
    setTimeInvalid,
    setBringInvalid,
    planner,
    bookedBay,
    bayRequirement,
    window,
    check,
    reason: reason ? t(reason.key, { ...reason }) : null,
    error,
    pending: update.isPending,
    submit,
  }
}

export type MoveAppointmentForm = ReturnType<typeof useMoveAppointment>
