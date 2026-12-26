import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateWorkshopOrder, useWorkshopOrder, type PlannerBooking } from '@/api/workshop'
import { getErrorMessage } from '@/lib/error-utils'
import { intervalsOverlap } from '@/features/workshop/planner/planner-hours'

type ScheduleSetters = {
  setMechanicId: (update: (current: string | null) => string | null) => void
  setBayId: (update: (current: string) => string) => void
  setStartAt: (update: (current: string) => string) => void
  setEndAt: (update: (current: string) => string) => void
}

/**
 * Order mode of the create sheet: loads the order to schedule and, once per order, fills the fields the URL left
 * empty with the order's own mechanic, bay and times. Returns the order's current mechanic, so the PATCH can leave
 * it out when the advisor did not change it.
 */
export function usePlannerScheduledOrder(scheduledOrderId: string | undefined, setters: ScheduleSetters) {
  const { data: order } = useWorkshopOrder(scheduledOrderId ?? '')
  const mechanicId = order?.mechanicId ?? order?.mechanic_id ?? null
  const appliedRef = useRef<string | null>(null)
  const { setMechanicId, setBayId, setStartAt, setEndAt } = setters

  useEffect(() => {
    if (!scheduledOrderId) {
      appliedRef.current = null
      return
    }
    if (!order || order.id !== scheduledOrderId || appliedRef.current === scheduledOrderId) return
    appliedRef.current = scheduledOrderId
    setMechanicId((current) => current ?? mechanicId)
    setBayId((current) => current || (order.bayId ?? order.bay_id) || '')
    setStartAt((current) => current || (order.scheduledStartAt ?? order.scheduled_start_at) || '')
    setEndAt((current) => current || (order.scheduledEndAt ?? order.scheduled_end_at) || '')
  }, [scheduledOrderId, order, mechanicId, setMechanicId, setBayId, setStartAt, setEndAt])

  return { order, mechanicId }
}

type RunningOrder = {
  status?: string
  car_with_customer_since?: unknown
  scheduledStartAt?: string | null
  scheduled_start_at?: string | null
}

/** In work with the car on site; a car the customer took along is planned like a new appointment (AUT-4621). */
export function isRunningOnSite(order: RunningOrder | undefined): boolean {
  return order?.status === 'IN_PROGRESS' && !order.car_with_customer_since
}

/** A running order keeps its time window; only a bay can be set on it (AUT-2521). */
export function isTimeLockedOrder(order: RunningOrder | undefined): boolean {
  return isRunningOnSite(order) && Boolean(order?.scheduledStartAt ?? order?.scheduled_start_at)
}

/** Reason of the last failed save in the schedule sheet; cleared with null. */
export function useScheduleError() {
  return useState<string | null>(null)
}

/** Order number of the first booking that overlaps the window and matches, ignoring the order being scheduled. */
export function findOverlappingBooking(
  bookings: PlannerBooking[],
  window: { startAt: string; endAt: string; ignoreOrderId?: string },
  matches: (booking: PlannerBooking) => boolean,
): string | null {
  const start = new Date(window.startAt)
  const end = new Date(window.endAt)
  const hit = bookings.find(
    (booking) =>
      booking.orderId !== window.ignoreOrderId &&
      matches(booking) &&
      intervalsOverlap(start, end, new Date(booking.scheduledStartAt), new Date(booking.scheduledEndAt)),
  )
  return hit?.orderNumber ?? null
}

/** Title, description and submit label of the create sheet: "Termin planen" for an existing order, else a new one. */
export function usePlannerSheetLabels(
  scheduledOrderId: string | undefined,
  orderNumber: string | undefined,
  /** A running order only gets a bay: "Bühne zuweisen" instead of "Termin planen" (AUT-2521). */
  bayOnly = false,
) {
  const { t } = useTranslation('workshop')
  if (!scheduledOrderId) {
    return {
      title: t('planner.createSheet.title'),
      description: '',
      submit: t('planner.createSheet.createButton'),
    }
  }
  if (bayOnly) {
    return {
      title: t('planner.createSheet.assignBayTitle'),
      description: t('planner.createSheet.assignBayDescription', { orderNumber: orderNumber ?? '…' }),
      submit: t('planner.createSheet.assignBayButton'),
    }
  }
  return {
    title: t('planner.createSheet.scheduleTitle'),
    description: t('planner.createSheet.scheduleDescription', { orderNumber: orderNumber ?? '…' }),
    submit: t('planner.createSheet.scheduleButton'),
  }
}

type ScheduleValues = { bayId: string; mechanicId: string | null; startAt: string; endAt: string }

/** Saves bay, times and (only if the advisor changed it) the mechanic on the existing order. */
export function useScheduleExistingOrder(
  orderMechanicId: string | null,
  /** Closes the sheet and leaves for the saved order or the page it was planned from. */
  onDone: (orderId: string) => void,
  /** Gets the reason of a failed save (null when a new save starts), so the sheet can show it inline. */
  onError: (message: string | null) => void,
) {
  const { t } = useTranslation('workshop')
  const updateOrder = useUpdateWorkshopOrder()
  const schedule = async (orderId: string, values: ScheduleValues) => {
    onError(null)
    try {
      await updateOrder.mutateAsync({
        id: orderId,
        bayId: values.bayId,
        ...(values.mechanicId !== orderMechanicId ? { mechanicId: values.mechanicId } : {}),
        scheduledStartAt: values.startAt,
        scheduledEndAt: values.endAt,
      })
      toast.success(t('planner.createSheet.toastScheduled'))
      onDone(orderId)
    } catch (caught) {
      onError(getErrorMessage(caught, t('planner.createSheet.toastCreateFailed')))
    }
  }
  return { schedule, isPending: updateOrder.isPending }
}
