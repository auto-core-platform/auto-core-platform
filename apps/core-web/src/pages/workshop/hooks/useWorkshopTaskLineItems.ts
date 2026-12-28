import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  useReplaceWorkshopTaskLineItems,
  workshopKeys,
  type ReplaceWorkshopTaskLineItemPayload,
} from '@/api/workshop'
import type {
  WorkshopLineItemType,
  WorkshopOrder,
  WorkshopTask,
  WorkshopTaskLineItem,
} from '@/api/types'
import { getErrorBody, getErrorMessage, getErrorStatus } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { withoutCancelledLineItems } from '@/lib/cancelled-line-item'
import { detectLineEdit, markTaskLineItemEdit, setTaskLineItemError } from '@/lib/task-line-item-errors'
import { linesToSend, nextSavedLines, type SavedLines } from './rebaseStandardFeeLines'

export interface TaskLineItemInput {
  id?: string
  type: WorkshopLineItemType
  itemNo: string
  description: string
  qty: number
  unitPrice: number
  grossUnitPrice?: number | null
  laborOperationId?: string | null
  standardAw?: number | null
  actualHours?: number | null
  internalCostRate?: number | null
  catalogItemId?: string | null
  standardFeeId?: string | null
  standardFeeAuto?: boolean
  deductionReason?: string | null
  revenueGroupId?: number
  revenueAccountName?: string
  /** Kept on the optimistic row, so a line of another payer is not merged into while it saves. */
  costBearer?: WorkshopTaskLineItem['costBearer']
  /** Kept on the optimistic row, so a package text line is not flagged while it saves. */
  packageVersionId?: string | null
  taxRate?: number
  taxReason?: string | null
  partExecutionStatus?: string | null
  standardTimeSource?: ReplaceWorkshopTaskLineItemPayload['standardTimeSource'] | null
  standardTimeFitmentId?: string | null
  isFixedPrice?: boolean
  lineDiscountPercent?: number
  lineDiscountAmount?: number
  priceSource?: ReplaceWorkshopTaskLineItemPayload['priceSource']
  priceGroupCode?: string | null
  priceRuleName?: string
}

/** AUT-4378: what the optimistic row of a deduction shows. */
function deductionUiFields({ deductionReason, revenueAccountName }: TaskLineItemInput) {
  return { deductionReason: deductionReason ?? undefined, revenueAccountName }
}

export function buildUiLineItems(
  taskId: string,
  items: TaskLineItemInput[],
): WorkshopTaskLineItem[] {
  return items.map((item, index) => ({
    id: item.id ?? `tmp-${taskId}-${index}`,
    type: item.type,
    itemNo: item.itemNo,
    description: item.description,
    qty: item.qty,
    unitPrice: item.unitPrice,
    grossUnitPrice: item.grossUnitPrice,
    laborOperationId: item.laborOperationId,
    standardAw: item.standardAw ?? null,
    actualHours: item.actualHours ?? null,
    internalCostRate: item.internalCostRate ?? null,
    catalogItemId: item.catalogItemId ?? null,
    packageVersionId: item.packageVersionId,
    costBearer: item.costBearer,
    taxRate: item.taxRate,
    taxReason: item.taxReason,
    standardFeeId: item.standardFeeId ?? undefined,
    standardFeeAuto: item.standardFeeAuto,
    ...deductionUiFields(item),
    standardTimeSource: item.standardTimeSource ?? null,
    standardTimeFitmentId: item.standardTimeFitmentId ?? null,
    isFixedPrice: item.isFixedPrice,
    lineDiscountPercent: item.lineDiscountPercent,
    lineDiscountAmount: item.lineDiscountAmount,
    priceSource: item.priceSource,
    priceGroupCode: item.priceGroupCode,
    priceRuleName: item.priceRuleName,
    partExecutionStatus: item.partExecutionStatus as WorkshopTaskLineItem['partExecutionStatus'],
  }))
}

function isClientTempLineItemId(id: string): boolean {
  return id.startsWith('tmp-') || id.startsWith('li-')
}

/** Lines without a rate (new ones) leave it to the server's prefill. */
function lineVatFields({ taxRate, taxReason }: Pick<TaskLineItemInput, 'taxRate' | 'taxReason'>) {
  return taxRate === undefined ? {} : { taxRate, taxReason: taxReason ?? null }
}

function newPartFields({
  type,
  catalogItemId,
  priceSource,
}: Pick<TaskLineItemInput, 'type' | 'catalogItemId' | 'priceSource'>): Partial<ReplaceWorkshopTaskLineItemPayload> {
  if (type !== 'PART' || !catalogItemId) return {}
  // The server prices a new part line unless the price is manual.
  return { catalogItemId, ...(priceSource ? { priceSource } : {}) }
}

function newLineFields({
  type,
  catalogItemId,
  standardTimeSource,
  standardTimeFitmentId,
  priceSource,
  standardFeeId,
  isFixedPrice,
}: Pick<
  TaskLineItemInput,
  'type' | 'catalogItemId' | 'standardTimeSource' | 'standardTimeFitmentId' | 'priceSource' | 'standardFeeId' | 'isFixedPrice'
>): Partial<ReplaceWorkshopTaskLineItemPayload> {
  return {
    ...newPartFields({ type, catalogItemId, priceSource }),
    ...(standardTimeSource ? { standardTimeSource } : {}),
    ...(standardTimeFitmentId ? { standardTimeFitmentId } : {}),
    ...(standardFeeId ? { standardFeeId } : {}),
    ...(isFixedPrice ? { isFixedPrice } : {}),
  }
}

/** AUT-4378: a new deduction is entered as a gross amount with reason and account. */
function newDeductionFields({
  grossUnitPrice,
  deductionReason,
  revenueGroupId,
}: Pick<TaskLineItemInput, 'grossUnitPrice' | 'deductionReason' | 'revenueGroupId'>) {
  return deductionReason ? { grossUnitPrice, deductionReason, revenueGroupId } : {}
}

export function buildApiLineItemsPayload(
  items: TaskLineItemInput[],
): ReplaceWorkshopTaskLineItemPayload[] {
  return withoutCancelledLineItems(items).map(
    ({
      id,
      type,
      itemNo,
      description,
      qty,
      unitPrice,
      laborOperationId,
      standardAw,
      actualHours,
      internalCostRate,
      catalogItemId,
      standardTimeSource,
      standardTimeFitmentId,
      standardFeeId,
      taxRate,
      taxReason,
      lineDiscountPercent,
      lineDiscountAmount,
      priceSource,
      grossUnitPrice,
      deductionReason,
      revenueGroupId,
      isFixedPrice,
    }) => {
      const payload: ReplaceWorkshopTaskLineItemPayload = {
        type,
        itemNo,
        description,
        qty,
        unitPrice,
        laborOperationId,
        standardAw: standardAw ?? null,
        actualHours: actualHours ?? null,
        internalCostRate: internalCostRate ?? null,
        ...lineVatFields({ taxRate, taxReason }),
        ...(lineDiscountPercent === undefined ? {} : { lineDiscountPercent }),
        ...(lineDiscountAmount === undefined ? {} : { lineDiscountAmount }),
      }

      if (id && !isClientTempLineItemId(id)) {
        payload.id = id
      } else {
        // Only new lines send these; saved lines keep theirs on the server.
        Object.assign(
          payload,
          newLineFields({ type, catalogItemId, standardTimeSource, standardTimeFitmentId, priceSource, standardFeeId, isFixedPrice }),
          newDeductionFields({ grossUnitPrice, deductionReason, revenueGroupId }),
        )
      }

      return payload
    },
  )
}

function readSavedTask(updatedOrder: WorkshopOrder, taskId: string): WorkshopTask | undefined {
  return updatedOrder.tasks?.find((task) => task.id === taskId)
}

/**
 * Returns and issues raise the version outside this hook, so the refetched task can be ahead of the last save.
 * Not while an override pins the lines: they are older than the refetch, and its version would let them
 * overwrite what someone else saved in between.
 */
function pickExpectedVersion(saved: number | undefined, refetched: number | undefined, linesPinned: boolean): number {
  if (linesPinned) return saved ?? refetched ?? 0
  return Math.max(saved ?? 0, refetched ?? 0)
}

/** Only a stale version (or a 409 without a specific code); coded domain rejections keep their own message. */
function isVersionConflict(error: unknown): boolean {
  if (getErrorStatus(error) !== 409) return false
  const code = getErrorBody(error)?.code
  return !code || code === 'HTTP_409' || code === 'WORKSHOP_LINE_ITEMS_VERSION_CONFLICT'
}

/** A coded error keeps its own translated reason; a bare 400 gets the line-specific text. */
function lineItemsErrorMessage(error: unknown, status: number | null): string {
  const invalidLineItems = i18n.t('taskLineItems.toast.invalidLineItems', { ns: 'workshop' })
  if (status === 400) {
    return getErrorBody(error)?.code ? getErrorMessage(error, invalidLineItems) : invalidLineItems
  }
  return getErrorMessage(error, i18n.t('taskLineItems.toast.updateFailed', { ns: 'workshop' }))
}

/** The one field the user changed, with the value that was refused. */
function refusedInput(previous: TaskLineItemInput[], next: TaskLineItemInput[]) {
  const edit = detectLineEdit(previous, next)
  const item = edit && next.find((candidate) => candidate.id === edit.id)
  if (!edit || !item) return null
  return { ...edit, value: item[edit.field as 'qty' | 'unitPrice' | 'actualHours'] ?? null }
}

export interface UseWorkshopTaskLineItemsOptions {
  orderId: string | undefined
  isLocked: boolean
  getTasks?: () => WorkshopTask[]
}

export function useWorkshopTaskLineItems({
  orderId,
  isLocked,
  getTasks,
}: UseWorkshopTaskLineItemsOptions) {
  const queryClient = useQueryClient()
  const replaceTaskLineItems = useReplaceWorkshopTaskLineItems()
  const [taskLineItemOverrides, setTaskLineItemOverrides] = useState<
    Record<string, WorkshopTask['lineItems']>
  >({})
  const lineItemSaveSeq = useRef<Record<string, number>>({})
  const lineItemsVersionByTaskRef = useRef<Record<string, number>>({})
  const saveChainByTaskRef = useRef<Record<string, Promise<void>>>({})
  const savedLinesByTaskRef = useRef<Record<string, SavedLines>>({})

  const removeTaskLineItemOverride = (taskId: string) => {
    setTaskLineItemOverrides((previous) => {
      const next = { ...previous }
      delete next[taskId]
      return next
    })
  }

  const handleTaskLineItemsChange = async (
    taskId: string,
    items: TaskLineItemInput[],
    options?: { returnLocationId?: string },
  ) => {
    if (isLocked || !orderId) return

    const saveSeq = (lineItemSaveSeq.current[taskId] ?? 0) + 1
    lineItemSaveSeq.current[taskId] = saveSeq

    const currentTasks = getTasks?.() ?? []
    const currentTask = currentTasks.find((task) => task.id === taskId)
    const previousItems = currentTask?.lineItems ?? []
    const nextItemsForUi = buildUiLineItems(taskId, items)
    // Read at edit time: it tells which lines the user was looking at.
    const linesPinned = taskLineItemOverrides[taskId] !== undefined
    const edit = {
      savedCount: savedLinesByTaskRef.current[taskId]?.count ?? 0,
      seen: taskLineItemOverrides[taskId] ?? previousItems,
      next: items,
    }

    setTaskLineItemOverrides((previous) => ({
      ...previous,
      [taskId]: nextItemsForUi,
    }))

    markTaskLineItemEdit(taskId, detectLineEdit(previousItems, items))
    setTaskLineItemError(taskId, null)

    const saveOperation = async () => {
      const expectedLineItemsVersion = pickExpectedVersion(
        lineItemsVersionByTaskRef.current[taskId],
        currentTask?.lineItemsVersion,
        linesPinned,
      )

      try {
        const updatedOrder = await replaceTaskLineItems.mutateAsync({
          orderId,
          taskId,
          expectedLineItemsVersion,
          // A save that answered after this edit may have changed the standard fee lines.
          items: buildApiLineItemsPayload(linesToSend(savedLinesByTaskRef.current[taskId], edit)),
          returnLocationId: options?.returnLocationId,
        })

        const savedTask = readSavedTask(updatedOrder, taskId)
        if (typeof savedTask?.lineItemsVersion === 'number') {
          lineItemsVersionByTaskRef.current[taskId] = savedTask.lineItemsVersion
          savedLinesByTaskRef.current[taskId] = nextSavedLines(savedLinesByTaskRef.current[taskId], savedTask.lineItems)
        }

        if (lineItemSaveSeq.current[taskId] !== saveSeq) return

        removeTaskLineItemOverride(taskId)
      } catch (error: unknown) {
        if (isVersionConflict(error)) {
          delete lineItemsVersionByTaskRef.current[taskId]
          delete saveChainByTaskRef.current[taskId]
          delete savedLinesByTaskRef.current[taskId]
          removeTaskLineItemOverride(taskId)
          await queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) })
          toast.error(
            i18n.t('taskLineItems.toast.conflictStale', { ns: 'workshop' }),
          )
          throw error
        }

        // The lines pinned below belong to the version just sent, also when no save has succeeded yet.
        lineItemsVersionByTaskRef.current[taskId] = expectedLineItemsVersion

        if (lineItemSaveSeq.current[taskId] !== saveSeq) return

        setTaskLineItemOverrides((previous) => ({
          ...previous,
          [taskId]: previousItems,
        }))

        const message = lineItemsErrorMessage(error, getErrorStatus(error))
        setTaskLineItemError(taskId, message, refusedInput(previousItems, items))
        toast.error(message)
      }
    }

    const previousChain = saveChainByTaskRef.current[taskId] ?? Promise.resolve()
    const nextChain = previousChain.then(saveOperation)
    saveChainByTaskRef.current[taskId] = nextChain
    await nextChain.catch(() => undefined)
  }

  const clearTaskLineItemOverrides = (taskId: string) => {
    removeTaskLineItemOverride(taskId)
    delete lineItemSaveSeq.current[taskId]
    delete lineItemsVersionByTaskRef.current[taskId]
    delete saveChainByTaskRef.current[taskId]
    delete savedLinesByTaskRef.current[taskId]
  }

  return {
    taskLineItemOverrides,
    handleTaskLineItemsChange,
    clearTaskLineItemOverrides,
    isReplacingLineItems: replaceTaskLineItems.isPending,
  }
}
