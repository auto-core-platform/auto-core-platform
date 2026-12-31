import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ReduceIssuedPartLineInput } from '@/api/workshop-part-lines'
import type { WorkshopOrder } from '@/api/types'
import { workshopKeys } from '@/api/workshop/keys'
import { useReportInvalidLineField } from '@/features/workshop/invalid-line-fields'
import { runPartLineAction } from '@/features/workshop/run-part-line-action'
import { useQuantityWithUnit } from '@/lib/inventory-unit'
import { setTaskLineItemError } from '@/lib/task-line-item-errors'
import type { TaskLineItem } from './TaskLineItemEditor'

/** The open question: the issued line, the new quantity and what goes back into stock. */
export interface IssuedQuantityQuestion {
  line: TaskLineItem
  issued: number
  quantity: number
  returned: number
}

interface IssuedQuantityReduceInput {
  orderId: string
  taskId: string
  lineItems: TaskLineItem[]
  readOnly: boolean
  /** The plain edit, for every quantity that needs no question. */
  updateQuantity: (lineItemId: string, quantity: number) => void
  onReduceIssued?: (input: ReduceIssuedPartLineInput) => Promise<void>
}

/** The API keeps three decimals; without this 1.5 - 1.2 would not be 0.3. */
const roundQuantity = (quantity: number) => Math.round(quantity * 1000) / 1000

/** AUT-4827: a quantity below the issued one asks for the bin first. Until the answer nothing is saved. */
export function useIssuedQuantityReduce({ orderId, taskId, lineItems, readOnly, updateQuantity, onReduceIssued }: IssuedQuantityReduceInput) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const quantityWithUnit = useQuantityWithUnit()
  const [question, setQuestion] = useState<IssuedQuantityQuestion | null>(null)
  const [isPending, setIsPending] = useState(false)
  // Nobody finishes the order with the old quantity while the question is open.
  useReportInvalidLineField('return-staged-bin', question !== null)

  /** Quantities of the server's order: a row that is being saved, or was refused, does not have them. */
  function questionFor(lineItemId: string, quantity: number): IssuedQuantityQuestion | null {
    const row = lineItems.find((line) => line.id === lineItemId)
    if (readOnly || !onReduceIssued || row?.type !== 'PART') return null
    const order = queryClient.getQueryData<WorkshopOrder>(workshopKeys.order(orderId))
    const saved = order?.tasks?.flatMap((task) => task.lineItems ?? []).find((line) => line.id === lineItemId)
    const { consumedQty: issued = 0, stagedQty = 0, onOrderQty = 0, unit } = saved ?? row
    if (!(quantity > 0 && quantity < issued) || stagedQty > 0 || onOrderQty > 0) return null
    return { line: { ...row, unit }, issued, quantity, returned: roundQuantity(issued - quantity) }
  }

  function onQuantity(lineItemId: string, quantity: number) {
    const next = questionFor(lineItemId, quantity)
    if (!next) {
      updateQuantity(lineItemId, quantity)
      return
    }
    setTaskLineItemError(taskId, null)
    setQuestion(next)
  }

  async function confirm({ returnLocationId }: { returnLocationId: string }) {
    if (!question || !onReduceIssued) return
    const { line, issued, quantity, returned } = question
    setIsPending(true)
    // Also after a refusal: the reloaded order then shows the quantity to go on with.
    await runPartLineAction(
      () => onReduceIssued({ lineItemId: line.id, quantity, issuedQuantity: issued, returnLocationId }),
      t('partBlockers.returnDialog.reduceDone', { quantity: quantityWithUnit(returned, line.unit) }),
      t('partBlockers.returnDialog.reduceFailed'),
    )
    setIsPending(false)
    setQuestion(null)
  }

  return {
    onQuantity,
    /** What was typed, so the field keeps it while the question is open. */
    pendingQuantity: (lineItemId: string) => (question?.line.id === lineItemId ? question.quantity : undefined),
    dialog: { orderId, question, isPending, onClose: () => setQuestion(null), onConfirm: confirm },
  }
}
