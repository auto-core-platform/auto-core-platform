import type { WorkshopOrder } from '@/api/types'
import { ReturnStagedLineDialog } from './components/ReturnStagedLineDialog'
import { UndoIssueBinDialog } from './components/UndoIssueBinDialog'
import { useOrderPartLinePalette } from './use-order-part-line-palette'

/**
 * Publishes the part-line actions of the order page to Cmd+K while mounted (AUT-2404);
 * renders only the dialogs that ask for a bin: "Zurück ins Lager" (AUT-3125) and "Entnahme zurücknehmen" (AUT-631).
 */
export function OrderPartLinePalette({ order, isLocked }: { order: Pick<WorkshopOrder, 'id' | 'tasks'>; isLocked: boolean }) {
  const { returnTarget, closeReturn, undoBinTarget, closeUndoBin } = useOrderPartLinePalette(order, isLocked)
  if (undoBinTarget) {
    return (
      <UndoIssueBinDialog
        orderId={order.id}
        taskId={undoBinTarget.taskId}
        line={undoBinTarget.line}
        onClose={closeUndoBin}
      />
    )
  }
  if (!returnTarget) return null
  return (
    <ReturnStagedLineDialog
      orderId={order.id}
      taskId={returnTarget.taskId}
      line={returnTarget.line}
      onClose={closeReturn}
    />
  )
}
