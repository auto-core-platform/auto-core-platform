import { DeductionDialog } from './DeductionDialog'
import type { TaskLineItem } from './TaskLineItemEditor'
import { TaskLineItemsSavingStatus } from './TaskLineItemsSavingStatus'
import { TaskPackagePicker } from './TaskPackagePicker'

/** Saving status of a task's lines plus the add-package and add-deduction actions. */
export function TaskLineItemsFooter({
  workshopOrderId,
  taskId,
  vehicleId,
  locked,
  onAddDeduction,
}: {
  workshopOrderId: string
  taskId: string
  vehicleId: string | null | undefined
  locked: boolean
  onAddDeduction: (line: TaskLineItem) => void
}) {
  return (
    <>
      <TaskLineItemsSavingStatus taskId={taskId} />
      <TaskPackagePicker workshopOrderId={workshopOrderId} taskId={taskId} vehicleId={vehicleId} disabled={locked} />
      {!locked && <DeductionDialog taskId={taskId} onAdd={onAddDeduction} />}
    </>
  )
}
