import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { workshopOrderDetailQueryOptions } from '@/api/workshop'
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

/** The line as the refreshed order has it: after a refused return, `snapshot` shows an outdated maximum and bin. */
function useRefreshedLine(orderId: string, taskId: string, snapshot: PartBlockerLine): PartBlockerLine {
  const { data } = useQuery(workshopOrderDetailQueryOptions(orderId))
  const task = data?.tasks?.find((candidate) => candidate.id === taskId)
  const fresh = task?.lineItems?.find((candidate) => candidate.id === snapshot.id)
  return fresh ? { ...snapshot, ...fresh, id: snapshot.id, qty: fresh.qty ?? 0 } : snapshot
}

/** "Zurück ins Lager" for one line, shared by the row button and Strg+K; stays open when the return fails. */
export function ReturnStagedLineDialog({ orderId, taskId, line, onClose }: ReturnStagedLineDialogProps) {
  const { t } = useTranslation('workshop')
  const returnStaged = useReturnStagedWorkshopPartLine()
  const currentLine = useRefreshedLine(orderId, taskId, line)
  return (
    <ReturnStagedPartDialog
      open
      mode='return'
      line={currentLine}
      isPending={returnStaged.isPending}
      onClose={onClose}
      onConfirm={async ({ returnLocationId, quantity, stillNeeded = true }) => {
        const returned = await runPartLineAction(
          () =>
            returnStaged.mutateAsync({
              orderId,
              taskId,
              lineItemId: line.id,
              returnLocationId,
              quantity,
              stillNeeded,
            }),
          t('partBlockers.returned'),
          t('partBlockers.returnFailed'),
        )
        if (returned) onClose()
      }}
    />
  )
}
