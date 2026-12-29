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
  /** Old and new payer when only the payer changes; a cost bearer change names the bearers. */
  payerNames?: { from: string; to: string }
  /** A paying manufacturer's or goodwill invoice carries the claim it belongs to. */
  warrantyClaimId?: string
}

type Pending = PayerChangeRequest & {
  preview: PayerChangePreview
  /** Tells the caller whether the payer was changed. */
  done: (changed: boolean) => void
}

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
        ...(request.warrantyClaimId ? { warrantyClaimId: request.warrantyClaimId } : {}),
        priceDecision: { choice, recalculateManual, state: request.preview.state, changeId },
      })
      toast.success(t('workshop:payerPrices.changed'), {
        action: { label: t('workshop:payerPrices.undo'), onClick: () => void undo(taskId, changeId) },
        actionButtonStyle: { minHeight: 44 },
        duration: 10_000,
      })
      request.done(true)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, request.failure))
      request.done(false)
    }
    setAsking(null)
  }

  /** Resolves once the change is saved (true), or was cancelled or failed (false). */
  const change = (request: PayerChangeRequest) =>
    new Promise<boolean>((done) => {
      const run = async () => {
        const shown = await preview.mutateAsync({
          orderId: workshopOrderId,
          taskId: request.task.id,
          ...request.target,
        })
        const pending = { ...request, preview: shown, done }
        if (shown.lines.length > 0 || shown.unresolved.length > 0) setAsking(pending)
        else await apply(pending, 'NEW')
      }
      void run().catch((error: unknown) => {
        toast.error(getErrorMessage(error, request.failure))
        done(false)
      })
    })

  const bearerName = (bearer: CostBearer) => t(`enums:costBearer.${bearer}`)
  const namesOf = ({ task, target, payerNames }: Pending) => {
    if (payerNames) return payerNames
    const from = bearerName(task.cost_bearer ?? 'CUSTOMER')
    return { from, to: target.costBearer ? bearerName(target.costBearer) : from }
  }
  const cancel = (pending: Pending) => {
    setAsking(null)
    pending.done(false)
  }

  const dialog = asking ? (
    <PayerPricesDialog
      preview={asking.preview}
      {...namesOf(asking)}
      pending={updateTask.isPending}
      onTake={(recalculateManual) => void apply(asking, 'NEW', recalculateManual)}
      onKeep={() => void apply(asking, 'KEEP')}
      onCancel={() => cancel(asking)}
    />
  ) : null

  return { change, dialog, pending: preview.isPending || updateTask.isPending }
}
