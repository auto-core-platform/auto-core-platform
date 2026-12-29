import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useUpdateWorkshopOrder } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { storedBringFields } from '@/features/workshop/bring-time/bring-fields'
import type { MoveAppointmentTarget } from '@/features/workshop/reschedule/move-appointment'
import { useAccess } from '@/access/use-access'
import { canUpdateWorkshopOrder } from '@/features/actions/action-role-predicates'
import { runRescheduleWorkshopOrder } from '@/features/actions/work-order-row-actions'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { formatLocalDateInZone, formatTimeInZone } from '@/lib/format'
import { formatCustomerName } from '@/lib/format-customer-name'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { bayOccupiedMessage } from '@/features/workshop/planner/planner-bay-occupied'
import {
  canEditWorkshopOrderTimes,
  canRescheduleWorkshopOrder,
  isEndOnlySchedule,
  scheduleFromLocalTimes,
  timesEditorDates,
  workshopScheduleDateOptions,
} from '../workshop-schedule-date'
import { useAppointmentSaved } from './useAppointmentSaved'

function instant(value: string | null | undefined) {
  return value ?? null
}

/** What the "Termin verschieben" dialog starts from; null without a booked bay and window. */
function moveTargetOf(
  order: WorkshopOrder,
  { bayId, start, end }: { bayId: string | null; start: string | null; end: string | null },
): MoveAppointmentTarget | null {
  if (!bayId || !start || !end) return null
  return {
    orderId: order.id,
    orderNumber: order.order_number ?? `#${order.id}`,
    status: order.status,
    bayId,
    mechanicId: order.mechanicId ?? order.mechanic_id ?? null,
    mechanicName: null,
    startIso: start,
    endIso: end,
    customerName: order.customer ? formatCustomerName(order.customer) : null,
    bring: storedBringFields(order, start),
  }
}

/** Server-confirmed date change: the planner validates bay and mechanic availability. */
export function useWorkshopOrderSchedule(order: WorkshopOrder) {
  const { t } = useTranslation('workshop')
  const updateOrder = useUpdateWorkshopOrder()
  const start = instant(order.scheduledStartAt ?? order.scheduled_start_at)
  const end = instant(order.scheduledEndAt ?? order.scheduled_end_at)
  const bayId = order.bayId ?? order.bay_id ?? null
  const mayUpdate = canUpdateWorkshopOrder(useAccess())
  const canEdit = mayUpdate && canRescheduleWorkshopOrder({
    status: order.status,
    bayId,
    scheduledStartAt: start,
    scheduledEndAt: end,
  })
  const currentDate = start ? formatLocalDateInZone(new Date(start), DEFAULT_TIME_ZONE) : null
  const options = workshopScheduleDateOptions(new Date(), DEFAULT_TIME_ZONE, currentDate)
  const label = options.find((option) => option.value === currentDate)?.label ?? t('orderHeader.notSet')

  const endOnly = isEndOnlySchedule(order.status)
  const dates = timesEditorDates({ endOnly, startIso: start, endIso: end, now: new Date(), timeZone: DEFAULT_TIME_ZONE })
  const timesEditable =
    mayUpdate &&
    canEditWorkshopOrderTimes({ status: order.status, bayId, scheduledStartAt: start, scheduledEndAt: end }) &&
    !dates.sameDayOnly

  const before = moveTargetOf(order, { bayId, start, end })
  const appointment = useAppointmentSaved(before)

  const saveTimes = async (startTime: string, endTime: string, nextEndDate: string) => {
    if (!timesEditable || !start || !bayId) return false
    const next = scheduleFromLocalTimes(start, startTime, endTime, DEFAULT_TIME_ZONE, nextEndDate)
    if (!next) return false
    try {
      const sent = { ...next, ...(endOnly ? { scheduledStartAt: start } : {}) }
      appointment.confirm(sent, await updateOrder.mutateAsync({ id: order.id, bayId, ...sent }))
      return true
    } catch (error: unknown) {
      toast.error(
        bayOccupiedMessage(error, t, DEFAULT_TIME_ZONE) ??
          getPermissionAwareErrorMessage(error, t('planner.page.rescheduleFailed')),
      )
      return false
    }
  }

  const save = async (date: string) => {
    if (!canEdit || !start || !end || !bayId) return
    await runRescheduleWorkshopOrder(
      { orderId: order.id, bayId, startIso: start, endIso: end, date },
      async (payload) => appointment.confirm(payload, await updateOrder.mutateAsync(payload)),
      t,
    )
  }

  return {
    label,
    moveTarget: canEdit ? before : null,
    notice: appointment.notice,
    closeNotice: appointment.closeNotice,
    canEdit,
    pending: updateOrder.isPending,
    currentDate,
    options,
    save,
    times: {
      canEdit: timesEditable,
      endOnly,
      startDate: dates.startDate,
      endDate: dates.openEndDate,
      currentEndDate: dates.endDate,
      endDateOptions: dates.endDateOptions,
      start: formatTimeInZone(start, DEFAULT_TIME_ZONE) ?? '',
      end: formatTimeInZone(end, DEFAULT_TIME_ZONE) ?? '',
      pending: updateOrder.isPending,
      save: saveTimes,
    },
  }
}

export type WorkshopOrderScheduleView = ReturnType<typeof useWorkshopOrderSchedule>
