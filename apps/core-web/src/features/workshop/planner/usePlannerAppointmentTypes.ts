import { useEffect, useState } from 'react'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import { useAppointmentTypes, type AppointmentType } from '@/api/online-booking'
import { endAfterMinutes } from './planner-duration'

/** Active appointment types for the planner dialog; none (and no request) with online booking off or without the right. */
function usePlannerAppointmentTypes(enabled: boolean): AppointmentType[] {
  const access = useAccess()
  const onlineBooking = Boolean(useAuthSession().data?.onlineBookingEnabled)
  const allowed = enabled && onlineBooking && can(access, 'online_booking.appointment_type.read')
  const query = useAppointmentTypes({ enabled: allowed })
  if (!allowed) return []
  return (query.data ?? []).filter((type) => type.isActive)
}

type SelectionParams = {
  open: boolean
  /** Set while an existing order is scheduled: no type then. */
  scheduledOrderId?: string
  startAt: string
  setEndAt: (endIso: string) => void
  setReportedIssue: (update: (current: string) => string) => void
}

/** Chosen appointment type: sets the end (start + duration) and fills an empty reason with its name. */
export function usePlannerAppointmentTypeSelection({ open, scheduledOrderId, startAt, setEndAt, setReportedIssue }: SelectionParams) {
  const types = usePlannerAppointmentTypes(open && !scheduledOrderId)
  const [typeId, setTypeId] = useState('')
  // The sheet closed (or switched to scheduling an existing order): forget the type.
  const idle = !open || !!scheduledOrderId
  useEffect(() => {
    if (idle) setTypeId('')
  }, [idle])
  const onTypeChange = (type: AppointmentType | null) => {
    setTypeId(type?.id ?? '')
    if (!type) return
    const end = endAfterMinutes(startAt, type.defaultDurationMinutes)
    if (end) setEndAt(end)
    setReportedIssue((current) => current || type.name)
  }
  return { types, typeId, onTypeChange, payloadTypeId: typeId || undefined }
}
