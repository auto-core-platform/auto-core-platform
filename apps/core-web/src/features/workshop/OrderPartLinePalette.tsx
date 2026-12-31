import type { WorkshopOrder } from '@/api/types'
import { SuccessorPalette } from './SuccessorPalette'
import { ReturnStagedLineDialog } from './components/ReturnStagedLineDialog'
import { UndoIssueBinDialog } from './components/UndoIssueBinDialog'
import { useOrderPartLinePalette } from './use-order-part-line-palette'

/**
 * Publishes the part-line actions of the order page to Cmd+K while mounted (AUT-2404);
 * renders only the dialogs that ask for a bin: "Zurück ins Lager" (AUT-3125) and "Entnahme zurücknehmen" (AUT-631).
 */
export function OrderPartLinePalette({ order, isLocked }: { order: Pick<WorkshopOrder, 'id' | 'status' | 'tasks'>; isLocked: boolean }) {
  const { returnTarget, closeReturn, undoBinTarget, closeUndoBin } = useOrderPartLinePalette(order, isLocked)
  return (
    <>
      <SuccessorPalette order={order} enabled={!isLocked} paletteKey="successor-order" />
      {undoBinTarget ? (
        <UndoIssueBinDialog
          orderId={order.id}
          taskId={undoBinTarget.taskId}
          line={undoBinTarget.line}
          onClose={closeUndoBin}
        />
      ) : returnTarget ? (
        <ReturnStagedLineDialog
          orderId={order.id}
          taskId={returnTarget.taskId}
          line={returnTarget.line}
          onClose={closeReturn}
        />
      ) : null}
    </>
  )
}
