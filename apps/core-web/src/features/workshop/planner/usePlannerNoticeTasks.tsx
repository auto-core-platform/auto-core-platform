import { VehicleNoticeBanner } from '@/components/vehicles/VehicleNoticeBanner'
import type { PlannerCreatePrefill } from '@/components/workshop/planner/PlannerCreateSheet'
import { useIntakeNoticeTasks } from '@/features/workshop/use-intake-notice-tasks'

/**
 * Open campaigns, recalls and warnings of the vehicle chosen in the planner sheet, offered as tasks of the
 * new order like at intake. Nothing when an existing order is only scheduled.
 */
export function usePlannerNoticeTasks(
  prefill: PlannerCreatePrefill | null,
  selectedVehicleId: string | undefined,
  scheduledOrderId: string | undefined,
) {
  const vehicleId = scheduledOrderId ? undefined : selectedVehicleId
  const preselected =
    prefill?.noticeId && prefill.vehicleId === vehicleId
      ? { id: prefill.noticeId, label: prefill.reportedProblem ?? '' }
      : undefined
  const tasks = useIntakeNoticeTasks(vehicleId, Boolean(vehicleId), preselected)
  const banner = vehicleId ? <VehicleNoticeBanner vehicleId={vehicleId} taskSelection={tasks.selection} /> : null
  return { ...tasks, banner }
}
