import type { WorkshopOrder } from '@/api/types'
import { ReturnStagedLineDialog } from './components/ReturnStagedLineDialog'
import { useOrderPartLinePalette } from './use-order-part-line-palette'

/**
 * Publishes the part-line actions of the order page to Cmd+K while mounted (AUT-2404);
 * renders only the dialog "Zurück ins Lager" opens (AUT-3125).
 */
export function OrderPartLinePalette({ order, isLocked }: { order: Pick<WorkshopOrder, 'id' | 'tasks'>; isLocked: boolean }) {
  const { returnTarget, closeReturn } = useOrderPartLinePalette(order, isLocked)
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
