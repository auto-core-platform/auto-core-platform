import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useUpdateWorkshopOrder } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { useAccess } from '@/access/use-access'
import { canUpdateWorkshopOrder } from '@/features/actions/action-role-predicates'
import { runRescheduleWorkshopOrder } from '@/features/actions/work-order-row-actions'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { formatLocalDateInZone, formatTimeInZone } from '@/lib/format'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import {
  canEditWorkshopOrderTimes,
  canRescheduleWorkshopOrder,
  isEndOnlySchedule,
  scheduleFromLocalTimes,
  workshopScheduleDateOptions,
} from '../workshop-schedule-date'

function instant(value: string | null | undefined) {
  return value ?? null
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

  const endDate = end ? formatLocalDateInZone(new Date(end), DEFAULT_TIME_ZONE) : null
  const timesEditable =
    mayUpdate &&
    canEditWorkshopOrderTimes({ status: order.status, bayId, scheduledStartAt: start, scheduledEndAt: end }) &&
    currentDate === endDate
  const endOnly = isEndOnlySchedule(order.status)

  const saveTimes = async (startTime: string, endTime: string) => {
    if (!timesEditable || !start || !bayId) return false
    const next = scheduleFromLocalTimes(start, startTime, endTime, DEFAULT_TIME_ZONE)
    if (!next) return false
    try {
      await updateOrder.mutateAsync({
        id: order.id,
        bayId,
        ...next,
        ...(endOnly ? { scheduledStartAt: start } : {}),
      })
      return true
    } catch (error: unknown) {
      toast.error(getPermissionAwareErrorMessage(error, t('planner.page.rescheduleFailed')))
      return false
    }
  }

  const save = async (date: string) => {
    if (!canEdit || !start || !end || !bayId) return
    await runRescheduleWorkshopOrder(
      { orderId: order.id, bayId, startIso: start, endIso: end, date },
      updateOrder.mutateAsync,
      t,
    )
  }

  return {
    label,
    canEdit,
    pending: updateOrder.isPending,
    currentDate,
    options,
    save,
    times: {
      canEdit: timesEditable,
      endOnly,
      start: formatTimeInZone(start, DEFAULT_TIME_ZONE) ?? '',
      end: formatTimeInZone(end, DEFAULT_TIME_ZONE) ?? '',
      pending: updateOrder.isPending,
      save: saveTimes,
    },
  }
}

export type WorkshopOrderScheduleView = ReturnType<typeof useWorkshopOrderSchedule>
