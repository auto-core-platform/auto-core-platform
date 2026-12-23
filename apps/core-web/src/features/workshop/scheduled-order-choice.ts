import { useMemo, useState } from 'react'
import { useWorkshopOrders } from '@/api/workshop'
import type { CreateWorkshopOrderPayload, WorkshopOrder } from '@/api/types'
import { formatDate } from '@/lib/format/display'
import { getErrorCode } from '@/lib/error-utils'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'

export type ScheduledOrderChoice = 'take' | 'separate'

const SCHEDULED_ORDERS_PAGE_SIZE = 50

export function scheduledStartOf(order: WorkshopOrder): string | null {
  return order.scheduledStartAt ?? order.scheduled_start_at ?? null
}

/** True when the appointment lies on the same calendar day (in the shop's time zone) as `now`. */
export function isScheduledToday(order: WorkshopOrder, now: Date = new Date(), timeZone: string = DEFAULT_TIME_ZONE): boolean {
  const start = scheduledStartOf(order)
  return start === null || formatDate(start, { timeZone }) === formatDate(now, { timeZone })
}

/** The appointment the backend would offer for an intake: the scheduled order closest to now. */
export function pickScheduledOrder(orders: WorkshopOrder[], now: Date = new Date()): WorkshopOrder | null {
  const distance = (order: WorkshopOrder) => {
    const start = scheduledStartOf(order)
    return start === null ? Number.POSITIVE_INFINITY : Math.abs(new Date(start).getTime() - now.getTime())
  }
  const scheduled = orders.filter((order) => order.status === 'SCHEDULED')
  return scheduled.reduce<WorkshopOrder | null>(
    (best, order) => (best === null || distance(order) < distance(best) ? order : best),
    null,
  )
}

/** Today's appointment is pre-selected; any other day needs an explicit choice (null). */
export function defaultScheduledChoice(order: WorkshopOrder | null, now: Date = new Date()): ScheduledOrderChoice | null {
  return order !== null && isScheduledToday(order, now) ? 'take' : null
}

export function scheduledChoicePayload(
  order: WorkshopOrder | null,
  choice: ScheduledOrderChoice | null,
): Pick<CreateWorkshopOrderPayload, 'scheduledOrderId' | 'createSeparate'> {
  if (order === null || choice === null) return {}
  return choice === 'take' ? { scheduledOrderId: order.id } : { createSeparate: true }
}

/** The appointment the advisor opened the intake from wins over the one closest to now. */
export function pickPreferredScheduledOrder(orders: WorkshopOrder[], preferredOrderId: string | undefined, now: Date = new Date()): WorkshopOrder | null {
  const preferred = preferredOrderId ? orders.find((order) => order.id === preferredOrderId && order.status === 'SCHEDULED') : undefined
  return preferred ?? pickScheduledOrder(orders, now)
}

export function useVehicleScheduledOrder(vehicleId: string, preferredOrderId?: string) {
  const filters = useMemo(() => [{ field: 'vehicle_id', value: vehicleId }], [vehicleId])
  const query = useWorkshopOrders({ page: 1, pageSize: SCHEDULED_ORDERS_PAGE_SIZE, filters }, { enabled: Boolean(vehicleId) })
  const orders = query.data?.data
  // keepPreviousData can still hold the previous vehicle's list right after a switch.
  const order = useMemo(
    () => pickPreferredScheduledOrder((orders ?? []).filter((o) => o.vehicle_id === vehicleId), preferredOrderId),
    [orders, vehicleId, preferredOrderId],
  )
  return { order, isLoading: query.isLoading, refetch: query.refetch }
}

/** State of the appointment decision in the intake dialog (AUT-1955). */
export function useScheduledOrderDecision(vehicleId: string, preferredOrderId?: string) {
  const scheduled = useVehicleScheduledOrder(vehicleId, preferredOrderId)
  // Keyed by vehicle, so a choice made for one vehicle never carries over to the next.
  const [state, setState] = useState<{ vehicleId: string; picked: ScheduledOrderChoice | null; missing: boolean }>({
    vehicleId,
    picked: null,
    missing: false,
  })
  const own = state.vehicleId === vehicleId ? state : { vehicleId, picked: null, missing: false }
  const { picked, missing } = own
  const setMissing = (next: boolean) => setState({ ...own, missing: next })
  // Today's appointment is pre-selected; another day stays open until the advisor chooses, unless the intake starts from that appointment.
  const fromAppointment = preferredOrderId !== undefined && scheduled.order?.id === preferredOrderId
  const choice = picked ?? (fromAppointment ? 'take' : defaultScheduledChoice(scheduled.order))
  return {
    order: scheduled.order,
    choice,
    /** The create takes over the appointment (SCHEDULED -> INTAKE) instead of opening a second order. */
    takesOver: choice === 'take' && scheduled.order !== null,
    showMissing: missing && choice === null,
    choose: (next: ScheduledOrderChoice) => {
      setState({ vehicleId, picked: next, missing: false })
    },
    /** The decision for the create payload; null (and the hint) while an appointment of another day is still open. */
    resolve: (): Pick<CreateWorkshopOrderPayload, 'scheduledOrderId' | 'createSeparate'> | null => {
      if (scheduled.order && choice === null) {
        setMissing(true)
        return null
      }
      return scheduledChoicePayload(scheduled.order, choice)
    },
    /** A stale list that missed the appointment or its newer texts (AUT-3906): reload it. */
    refetchOnDecisionRequired: (error: unknown) => {
      const code = getErrorCode(error)
      if (code === 'SCHEDULED_ORDER_DECISION_REQUIRED' || code === 'SCHEDULED_ORDER_TEXT_CHANGED') void scheduled.refetch()
    },
  }
}

export type ScheduledOrderDecision = ReturnType<typeof useScheduledOrderDecision>
