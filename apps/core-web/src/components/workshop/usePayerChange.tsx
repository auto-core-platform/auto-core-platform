import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { CostBearer, WorkshopTask } from '@/api/types'
import {
  usePayerChangePreview,
  useUndoPayerChange,
  useUpdateWorkshopTask,
  type PayerChangePreview,
  type PayerChangeTarget,
  type PriceDecision,
} from '@/api/workshop'
import { PayerPricesDialog } from '@/components/workshop/PayerPricesDialog'
import { getErrorMessage } from '@/lib/error-utils'

type PayerChangeRequest = {
  task: WorkshopTask
  target: PayerChangeTarget
  /** Shown when the change fails. */
  failure: string
  /** Name of the new payer when only the payer changes. */
  payerName?: string
}

type Pending = PayerChangeRequest & { preview: PayerChangePreview }

/**
 * AUT-4749: changes who pays a task. Asks about the prices when one would change, then offers "Rückgängig".
 * Render `dialog` next to the control that calls `change`.
 */
export function usePayerChange(workshopOrderId: string) {
  const { t } = useTranslation(['workshop', 'enums'])
  const preview = usePayerChangePreview()
  const updateTask = useUpdateWorkshopTask()
  const undoChange = useUndoPayerChange()
  const [asking, setAsking] = useState<Pending | null>(null)

  const undo = async (taskId: string, changeId: string) => {
    try {
      await undoChange.mutateAsync({ orderId: workshopOrderId, taskId, changeId })
      toast.success(t('workshop:payerPrices.undone'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('workshop:payerPrices.undoFailed')))
    }
  }

  const apply = async (
    request: Pending,
    choice: PriceDecision['choice'],
    recalculateManual = false,
  ) => {
    const changeId = crypto.randomUUID()
    const taskId = request.task.id
    try {
      await updateTask.mutateAsync({
        orderId: workshopOrderId,
        taskId,
        ...request.target,
        priceDecision: { choice, recalculateManual, state: request.preview.state, changeId },
      })
      toast.success(t('workshop:payerPrices.changed'), {
        action: { label: t('workshop:payerPrices.undo'), onClick: () => void undo(taskId, changeId) },
        actionButtonStyle: { minHeight: 44 },
        duration: 10_000,
      })
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, request.failure))
    }
    setAsking(null)
  }

  const change = async (request: PayerChangeRequest) => {
    try {
      const shown = await preview.mutateAsync({
        orderId: workshopOrderId,
        taskId: request.task.id,
        ...request.target,
      })
      const pending = { ...request, preview: shown }
      if (shown.lines.length > 0) setAsking(pending)
      else await apply(pending, 'NEW')
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, request.failure))
    }
  }

  const bearerName = (bearer: CostBearer) => t(`enums:costBearer.${bearer}`)
  const from = asking ? bearerName(asking.task.cost_bearer ?? 'CUSTOMER') : ''

  const dialog = asking ? (
    <PayerPricesDialog
      preview={asking.preview}
      from={from}
      to={
        asking.target.costBearer
          ? bearerName(asking.target.costBearer)
          : (asking.payerName ?? bearerName(asking.task.cost_bearer ?? 'CUSTOMER'))
      }
      pending={updateTask.isPending}
      onTake={(recalculateManual) => void apply(asking, 'NEW', recalculateManual)}
      onKeep={() => void apply(asking, 'KEEP')}
      onCancel={() => setAsking(null)}
    />
  ) : null

  return { change, dialog, pending: preview.isPending || updateTask.isPending }
}
