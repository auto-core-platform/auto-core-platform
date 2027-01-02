import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { PlannerCreatePrefill } from '@/components/workshop/planner/PlannerCreateSheet'
import type { PickerlPlanReturnState } from './planner-pickerl-plan'

/** The create answered with the §57a order that was already open: nothing of this booking was saved. */
export class PickerlOrderExistsError extends Error {
  /** Translated text for the sheet. */
  readonly text: string

  constructor(text: string) {
    super('pickerl order exists')
    this.text = text
  }
}

type CreatedOrder = {
  order_number?: string
  status?: string
  scheduledStartAt?: string | null
  scheduled_start_at?: string | null
}

/**
 * AUT-3662: what a §57a booking changes in the planner sheet: the create request adds the inspection task, and
 * after booking the planner goes back to the list it came from instead of opening the order.
 */
export function usePlannerPickerlBooking(prefill: PlannerCreatePrefill | null, open: boolean) {
  const navigate = useNavigate()
  const { t } = useTranslation('workshop')
  const plan = prefill?.pickerlPlan
  const pickerl = plan && !plan.plain

  /** The API answers a repeated §57a request with the existing order (200): only the requested slot is a booking. */
  function assertBooked(order: CreatedOrder, startAt: string) {
    if (!pickerl) return
    const start = order.scheduledStartAt ?? order.scheduled_start_at
    if (order.status === 'SCHEDULED' && start && Date.parse(start) === Date.parse(startAt)) return
    throw new PickerlOrderExistsError(t('planner.createSheet.pickerlOrderExists', { orderNumber: order.order_number }))
  }

  function leave(orderId: string, vehicleId = prefill?.vehicleId) {
    if (!plan?.returnTo) {
      navigate(`/workshop/orders/${orderId}`)
      return
    }
    const state: PickerlPlanReturnState | null = vehicleId ? { focusVehicleId: vehicleId } : null
    navigate(plan.returnTo, { replace: true, state })
  }

  // The §57a type is fixed, so the sheet offers no appointment types.
  const typesOpen = open && !pickerl

  return { active: Boolean(pickerl), typesOpen, payload: pickerl ? { createPickerlTask: true } : {}, assertBooked, leave }
}
