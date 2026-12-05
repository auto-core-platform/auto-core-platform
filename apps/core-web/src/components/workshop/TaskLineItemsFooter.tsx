import { TaskLineItemsSavingStatus } from './TaskLineItemsSavingStatus'
import { TaskPackagePicker } from './TaskPackagePicker'

/** Saving status of a task's lines plus the add-package action. */
export function TaskLineItemsFooter({
  workshopOrderId,
  taskId,
  vehicleId,
  locked,
}: {
  workshopOrderId: string
  taskId: string
  vehicleId: string | null | undefined
  locked: boolean
}) {
  return (
    <>
      <TaskLineItemsSavingStatus taskId={taskId} />
      <TaskPackagePicker workshopOrderId={workshopOrderId} taskId={taskId} vehicleId={vehicleId} disabled={locked} />
    </>
  )
}
