import { useTranslation } from 'react-i18next'
import { useUndoIssueWorkshopPartLine } from '@/api/workshop-part-lines'
import { runPartLineAction } from '../run-part-line-action'
import type { PartBlockerLine } from '../part-blockers'
import { ReturnStagedPartDialog } from './ReturnStagedPartDialog'

interface UndoIssueBinDialogProps {
  orderId: string
  taskId: string
  line: PartBlockerLine
  onClose: () => void
}

/** Asks for the bin a part issued before the cutover goes back into (AUT-631); stays open when the undo fails. */
export function UndoIssueBinDialog({ orderId, taskId, line, onClose }: UndoIssueBinDialogProps) {
  const { t } = useTranslation('workshop')
  const undoIssue = useUndoIssueWorkshopPartLine()
  return (
    <ReturnStagedPartDialog
      open
      mode='undo'
      line={line}
      isPending={undoIssue.isPending}
      onClose={onClose}
      onConfirm={async ({ returnLocationId }) => {
        const undone = await runPartLineAction(
          () => undoIssue.mutateAsync({ orderId, taskId, lineItemId: line.id, returnLocationId }),
          t('partBlockers.returned'),
          t('partBlockers.undoFailed'),
        )
        if (undone) onClose()
      }}
    />
  )
}
