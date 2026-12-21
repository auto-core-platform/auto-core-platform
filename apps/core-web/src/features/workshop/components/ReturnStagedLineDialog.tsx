import { useTranslation } from 'react-i18next'
import { useReturnStagedWorkshopPartLine } from '@/api/workshop-part-lines'
import { runPartLineAction } from '../run-part-line-action'
import type { PartBlockerLine } from '../part-blockers'
import { ReturnStagedPartDialog } from './ReturnStagedPartDialog'

interface ReturnStagedLineDialogProps {
  orderId: string
  taskId: string
  line: PartBlockerLine
  onClose: () => void
}

/** "Zurück ins Lager" for one line, shared by the row button and Strg+K; stays open when the return fails. */
export function ReturnStagedLineDialog({ orderId, taskId, line, onClose }: ReturnStagedLineDialogProps) {
  const { t } = useTranslation('workshop')
  const returnStaged = useReturnStagedWorkshopPartLine()
  return (
    <ReturnStagedPartDialog
      open
      mode='return'
      line={line}
      isPending={returnStaged.isPending}
      onClose={onClose}
      onConfirm={async ({ returnLocationId, quantity }) => {
        const returned = await runPartLineAction(
          () =>
            returnStaged.mutateAsync({ orderId, taskId, lineItemId: line.id, returnLocationId, quantity }),
          t('partBlockers.returned'),
          t('partBlockers.returnFailed'),
        )
        if (returned) onClose()
      }}
    />
  )
}
