import { useNavigate } from 'react-router-dom'
import type { PlannerCreatePrefill } from '@/components/workshop/planner/PlannerCreateSheet'
import type { PickerlPlanReturnState } from './planner-pickerl-plan'

/**
 * AUT-3662: what a §57a booking changes in the planner sheet: the create request adds the inspection task, and
 * after booking the planner goes back to the list it came from instead of opening the order.
 */
export function usePlannerPickerlBooking(prefill: PlannerCreatePrefill | null) {
  const navigate = useNavigate()
  const plan = prefill?.pickerlPlan

  function leave(orderId: string, vehicleId: string) {
    if (!plan?.returnTo) {
      navigate(`/workshop/orders/${orderId}`)
      return
    }
    const state: PickerlPlanReturnState = { focusVehicleId: vehicleId }
    navigate(plan.returnTo, { replace: true, state })
  }

  return { active: Boolean(plan), payload: plan ? { createPickerlTask: true } : {}, leave }
}
