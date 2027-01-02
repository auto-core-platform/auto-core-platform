import { useEffect, useRef, useState, type ReactNode, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import type { components } from '@/api/generated/openapi'
import type { CostBearer, WorkshopLineItemType } from '@/api/types'
import type { ReduceIssuedPartLineInput } from '@/api/workshop-part-lines'
import { OnOrderRemoveDialog } from '@/features/part-cancellations/OnOrderRemoveDialog'
import { withoutCancelledLineItems } from '@/lib/cancelled-line-item'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { formatCurrency } from '@/lib/utils'
import { IssuedQuantityReduceDialog } from './IssuedQuantityReduceDialog'
import type { LaborResolveContext, LaborStandardTimeSource } from './labor-resolution'
import { PartScanList } from './PartScanList'
import { StagedLineRemoveDialog } from './StagedLineRemoveDialog'
import { LineConflictNotice } from './LineConflictNotice'
import { sumLineItems } from './task-line-item-edits'
import { TaskLineEntry } from './TaskLineEntry'
import { useLineArrangement } from './use-line-arrangement'
import { useLineMarks } from './use-line-marks'
import { TaskLineHeader, TaskLineRow, type TaskLineUpdates } from './TaskLineRow'
import { useIssuedQuantityReduce } from './useIssuedQuantityReduce'
import { LineItemTableError, useLineItemFieldError } from './useLineItemFieldError'
import { useLineItemUpdates } from './useLineItemUpdates'
import { useOnOrderPartLineRemoval } from './useOnOrderPartLineRemoval'
import { useStagedLineRemove } from './useStagedLineRemove'

type PriceSource = components['schemas']['PriceSource']

export interface TaskLineItem {
  id: string
  type: WorkshopLineItemType
  itemNo: string
  description: string
  /** The mechanic's own request text (AUT-2309). */
  requestedText?: string | null
  replacesItemNo?: string | null
  replacementListPrice?: number | string | null
  qty: number
  unitPrice: number
  /** Price incl. VAT of a gross-priced line; dropped when the net price is edited. */
  grossUnitPrice?: number | null
  /** AUT-4066: set by the server when the price is under the purchase price. */
  belowCost?: boolean
  /** Set on lines that came from a labor package. */
  packageVersionId?: string | null
  laborOperationId?: string | null
  standardAw?: number | null
  standardTimeSource?: LaborStandardTimeSource | null
  standardTimeFitmentId?: string | null
  /** AUT-4352: the unit price is the operation's fixed price; `standardAw` is the time of one unit. */
  isFixedPrice?: boolean
  /** AUT-4775: given away on purpose, and the fitment note of the catalog with its check. */
  isFreeOfCharge?: boolean
  fitmentNotes?: string
  fitmentConfirmedAt?: string
  actualHours?: number | null
  internalCostRate?: number | null
  /** Stock item of a part; a part without it is free text. */
  catalogItemId?: string | null
  /** AUT-640: cost bearer of a saved line; null takes the task's. */
  costBearer?: CostBearer | null
  /** AUT-4062: percent the customer pays of a goodwill line. */
  customerSharePct?: number | null
  /** AUT-4062: payer or share changed here, so the next save sends them. */
  bearerEdited?: boolean
  /** AUT-4070: the standard fee behind a fee line. */
  standardFeeId?: string | null
  /** AUT-4070: added by a trigger and not changed by hand since. */
  standardFeeAuto?: boolean
  /** AUT-4378: set on a deduction line (negative); account by id when new, by name when saved. */
  deductionReason?: string | null
  revenueGroupId?: number
  revenueAccountName?: string
  /** AUT-4368: VAT rate of a saved line and the reason of a 0 % line. */
  taxRate?: number
  taxReason?: string | null
  /** Part state of the server; with `blocksCompletion` the row offers the next step (issue, cancel, pick). */
  partExecutionStatus?: string | null
  blocksCompletion?: boolean
  stagedQty?: number
  consumedQty?: number
  /** Unit of the catalog item, from the server. */
  unit?: string
  returnLocationId?: string | null
  returnLocationLabel?: string | null
  onOrderQty?: number
  /** AUT-4354: line discount in percent and why the part costs what it costs. */
  lineDiscountPercent?: number
  lineDiscountAmount?: number
  priceSource?: PriceSource
  priceGroupCode?: string | null
  priceRuleName?: string
  /** AUT-644: core, deposit and exchange-part lines. */
  lineKind?: string | null
  linkedLineId?: string | null
  coreValueNet?: number | null
  starterBattery?: boolean
}

export interface TaskLineItemEditorProps {
  workshopOrderId: string
  /** With a vehicle and customer, labor time and rate follow the fitment and price group. */
  laborContext?: LaborResolveContext
  taskId: string
  /** AUT-4074: payer of new lines; a line with another payer is not merged into. */
  taskCostBearer?: CostBearer
  lineItems: TaskLineItem[]
  readOnly: boolean
  /** The task is finished. */
  taskDone?: boolean
  /** No entry field now; a button among the tools opens it. */
  entryClosed?: boolean
  onLineItemsChange: (items: TaskLineItem[], options?: { returnLocationId?: string }) => void
  /** Lowers an issued part and returns the difference; without it every quantity is a plain edit. */
  onReduceIssued?: (input: ReduceIssuedPartLineInput) => Promise<void>
  /** Quiet buttons below the entry line. */
  tools?: ReactNode
}

const MERGE_FLASH_MS = 500
const SUBTOTALS = [
  ['PART', 'taskLineEditor.subtotals.parts'],
  ['LABOR', 'taskLineEditor.subtotals.labor'],
  ['FEE', 'taskLineEditor.subtotals.fees'],
] as const

/** Shows for a moment which line took the added quantity. */
function useMergeFlash() {
  const [mergedId, setMergedId] = useState<string | null>(null)
  const timeout = useRef(0)
  useEffect(() => () => window.clearTimeout(timeout.current), [])
  const flash = (id: string) => {
    window.clearTimeout(timeout.current)
    setMergedId(id)
    timeout.current = window.setTimeout(() => setMergedId(null), MERGE_FLASH_MS)
  }
  return [mergedId, flash] as const
}

/** Parts, labor and fees of the task; the total stands in the row of the task. */
function Subtotals({ lines }: { lines: TaskLineItem[] }) {
  const { t } = useTranslation('workshop')
  const sums = SUBTOTALS.map(([type, label]) => ({ label, sum: sumLineItems(lines, type), used: lines.some((line) => line.type === type) })).filter(
    ({ used }) => used,
  )
  if (sums.length < 2) return null
  return (
    <p className="ml-auto flex flex-wrap justify-end gap-x-4 gap-y-1 px-2 py-1 text-xs tabular-nums text-muted-foreground" data-testid="task-line-subtotals">
      {sums.map(({ label, sum }) => (
        <span key={label}>{t(label)} {formatCurrency(sum)}</span>
      ))}
    </p>
  )
}

/** What a row may change, and the questions asked before a staged or ordered part is removed or an issued one is lowered. */
function useLineUpdates({
  workshopOrderId,
  taskId,
  lineItems,
  readOnly,
  onLineItemsChange,
  onReduceIssued,
}: Pick<TaskLineItemEditorProps, 'workshopOrderId' | 'taskId' | 'lineItems' | 'readOnly' | 'onLineItemsChange' | 'onReduceIssued'>) {
  const edits = useLineItemUpdates({ lineItems, readOnly, onLineItemsChange })
  const staged = useStagedLineRemove(lineItems, edits.removeLineItem, onLineItemsChange)
  const onOrder = useOnOrderPartLineRemoval(lineItems, !readOnly)
  const issued = useIssuedQuantityReduce({
    orderId: workshopOrderId,
    taskId,
    lineItems,
    readOnly,
    updateQuantity: edits.updateLineItemQuantity,
    onReduceIssued,
  })
  const updates: TaskLineUpdates = {
    onRemove: (id) => onOrder.remove(id, () => staged.handleRemoveLineItem(id)),
    onDescription: edits.updateLineItemDescription,
    onQuantity: issued.onQuantity,
    pendingQuantity: issued.pendingQuantity,
    onUnitPrice: edits.updateLineItemUnitPrice,
    onDiscount: edits.updateLineItemDiscount,
    onVat: edits.updateLineItemVat,
    onActualHours: edits.updateLaborActualHours,
    onBearer: edits.updateLineItemBearer,
  }
  const dialogs = (
    <>
      <StagedLineRemoveDialog line={staged.linePendingReturnRemove} onClose={staged.closeReturnRemove} onConfirm={staged.confirmReturnRemove} />
      <OnOrderRemoveDialog {...onOrder.dialog} />
      <IssuedQuantityReduceDialog {...issued.dialog} />
    </>
  )
  return { updates, dialogs }
}

/** The lines have more than one VAT rate, so each names its own. */
function hasMixedVat(lines: TaskLineItem[]): boolean {
  const rates = lines.map(({ taxRate }) => taxRate).filter((rate) => rate !== undefined)
  return new Set(rates).size > 1
}

/** Below the lines: the entry row, or the scanned parts of a task that takes no new ones. */
function LineListEnd({ readOnly, ...entry }: ComponentProps<typeof TaskLineEntry> & { readOnly: boolean }) {
  if (!readOnly) return <TaskLineEntry {...entry} />
  return (
    <div className="border-t px-3 text-sm empty:hidden">
      <PartScanList taskId={entry.taskId} />
    </div>
  )
}

/** The labor, parts and fees of one task with the entry row at their end. */
export function TaskLineItemEditor({
  workshopOrderId,
  laborContext,
  taskId,
  taskCostBearer,
  lineItems,
  readOnly,
  taskDone,
  entryClosed = false,
  onLineItemsChange,
  onReduceIssued,
  tools,
}: TaskLineItemEditorProps) {
  const { t } = useTranslation('workshop')
  const lineError = useLineItemFieldError(taskId)
  useEffect(() => {
    void ensureNamespaceLoaded('workshop')
  }, [])
  const [mergedId, flash] = useMergeFlash()
  const { updates, dialogs } = useLineUpdates({ workshopOrderId, taskId, lineItems, readOnly, onLineItemsChange, onReduceIssued })
  const lines = withoutCancelledLineItems(lineItems)
  const mixedVat = hasMixedVat(lines)
  const arrangementOf = useLineArrangement(workshopOrderId, taskId, lines)
  const marksOf = useLineMarks(workshopOrderId, taskId)

  return (
    <div className="space-y-2" data-workshop-task-editor={taskId}>
      <div className="@container rounded-lg border bg-card">
        <div role="table" aria-label={t('taskLineEditor.tableAria')} data-quiet-lines={readOnly ? undefined : ''}>
          {lines.length > 0 && <TaskLineHeader />}
          {lines.map((item) => (
            <TaskLineRow
              key={item.id}
              item={item}
              readOnly={readOnly}
              orderId={workshopOrderId}
              taskId={taskId}
              taskCostBearer={taskCostBearer ?? 'CUSTOMER'}
              lineError={lineError}
              updates={updates}
              arrangement={arrangementOf(item)}
              marks={marksOf(item)}
              merged={mergedId === item.id}
              mixedVat={mixedVat}
              taskDone={taskDone}
            />
          ))}
        </div>
        {lines.length === 0 && <p className="px-3 py-3 text-sm text-muted-foreground">{t('taskLineEditor.empty')}</p>}
        <LineListEnd
          readOnly={readOnly || entryClosed}
          taskId={taskId}
          workshopOrderId={workshopOrderId}
          laborContext={laborContext}
          taskCostBearer={taskCostBearer}
          onMerged={flash}
        />
        <div className="flex flex-wrap items-center gap-x-1 rounded-b-lg border-t bg-muted/30 px-1 py-1 not-has-[*]:hidden">
          {tools}
          <Subtotals lines={lines} />
        </div>
      </div>
      <LineItemTableError taskId={taskId} />
      <LineConflictNotice taskId={taskId} lines={lines} updates={updates} readOnly={readOnly} />
      {dialogs}
    </div>
  )
}
