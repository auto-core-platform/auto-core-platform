import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  useReplaceWorkshopTaskLineItems,
  workshopKeys,
  type ReplaceWorkshopTaskLineItemPayload,
} from '@/api/workshop'
import { useReduceIssuedWorkshopPartLine, type ReduceIssuedPartLineInput } from '@/api/workshop-part-lines'
import type {
  WorkshopLineItemType,
  WorkshopOrder,
  WorkshopTask,
  WorkshopTaskLineItem,
} from '@/api/types'
import { getErrorBody, getErrorMessage, getErrorStatus } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { withoutCancelledLineItems } from '@/lib/cancelled-line-item'
import {
  addTaskLineConflicts,
  changedLineValues,
  clearTaskLineConflicts,
  removeTaskLineConflicts,
  sameInput,
  type LineConflict,
} from '@/lib/task-line-conflicts'
import { detectLineEdit, markTaskLineItemEdit, setTaskLineItemError } from '@/lib/task-line-item-errors'
import { markPriceEdits, withSavedPrices } from './line-price-edits'
import { adoptSavedIds, clientKeyFields, isClientTempLineItemId } from './line-client-keys'
import { linesToSend, nextSavedLines, type FeeField, type SavedLines } from './rebaseStandardFeeLines'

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
  customerSharePct?: number | null
  bearerEdited?: boolean
  priceEdited?: boolean
  discountEdited?: boolean
  feeEdits?: FeeField[]
  /** Kept on the optimistic row, so a package text line is not flagged while it saves. */
  packageVersionId?: string | null
  taxRate?: number
  taxReason?: string | null
  partExecutionStatus?: string | null
  /** Part line a core or deposit line hangs on. */
  linkedLineId?: string | null
  standardTimeSource?: ReplaceWorkshopTaskLineItemPayload['standardTimeSource'] | null
  standardTimeFitmentId?: string | null
  isFixedPrice?: boolean
  /** AUT-4775: kept on the optimistic row; the server stores them through their own routes. */
  isFreeOfCharge?: boolean
  fitmentNotes?: string
  fitmentConfirmedAt?: string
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

/** A saved line, or the optimistic row of one that is being saved. */
export type UiTaskLineItem = WorkshopTaskLineItem & {
  /** AUT-4062: kept until the save answers, so a following edit sends the payer again. */
  bearerEdited?: boolean
  priceEdited?: boolean
  discountEdited?: boolean
  feeEdits?: FeeField[]
}

export function buildUiLineItems(
  taskId: string,
  items: TaskLineItemInput[],
): UiTaskLineItem[] {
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
    customerSharePct: item.customerSharePct,
    bearerEdited: item.bearerEdited,
    priceEdited: item.priceEdited,
    discountEdited: item.discountEdited,
    feeEdits: item.feeEdits,
    taxRate: item.taxRate,
    taxReason: item.taxReason,
    standardFeeId: item.standardFeeId ?? undefined,
    standardFeeAuto: item.standardFeeAuto,
    ...deductionUiFields(item),
    standardTimeSource: item.standardTimeSource ?? null,
    standardTimeFitmentId: item.standardTimeFitmentId ?? null,
    isFixedPrice: item.isFixedPrice,
    // A typed price takes the mark off, as the server does.
    isFreeOfCharge: item.unitPrice === 0 ? item.isFreeOfCharge : undefined,
    fitmentNotes: item.fitmentNotes,
    fitmentConfirmedAt: item.fitmentConfirmedAt,
    lineDiscountPercent: item.lineDiscountPercent,
    lineDiscountAmount: item.lineDiscountAmount,
    priceSource: item.priceSource,
    priceGroupCode: item.priceGroupCode,
    priceRuleName: item.priceRuleName,
    partExecutionStatus: item.partExecutionStatus as WorkshopTaskLineItem['partExecutionStatus'],
  }))
}

/** AUT-4062: untouched payers stay as stored, so a switched-off split does not refuse other edits. */
function lineBearerFields({ bearerEdited, costBearer, customerSharePct }: TaskLineItemInput) {
  return bearerEdited ? { costBearer: costBearer ?? null, customerSharePct: customerSharePct ?? null } : {}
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
  return withoutCancelledLineItems(items).map((item) => {
    const {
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
    } = item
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
      ...lineBearerFields(item),
    }

    if (id && !isClientTempLineItemId(id)) {
      payload.id = id
    } else {
      // Only new lines send these; saved lines keep theirs on the server.
      Object.assign(
        payload,
        clientKeyFields(id),
        newLineFields({ type, catalogItemId, standardTimeSource, standardTimeFitmentId, priceSource, standardFeeId, isFixedPrice }),
        newDeductionFields({ grossUnitPrice, deductionReason, revenueGroupId }),
      )
    }

    return payload
  })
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

/** AUT-4067: only the stale version; every other refusal keeps its own reason. */
function isVersionConflict(error: unknown): boolean {
  return getErrorBody(error)?.code === 'WORKSHOP_LINE_ITEMS_VERSION_CONFLICT'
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

type LineOverrides = Record<string, WorkshopTask['lineItems']>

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
  const reduceIssued = useReduceIssuedWorkshopPartLine()
  const [taskLineItemOverrides, setTaskLineItemOverrides] = useState<LineOverrides>({})
  /** The same overrides, also between two renders: a scan can add a line right after another change. */
  const overrides = useRef<LineOverrides>({})
  const lineItemSaveSeq = useRef<Record<string, number>>({})
  const lineItemsVersionByTaskRef = useRef<Record<string, number>>({})
  const saveChainByTaskRef = useRef<Record<string, Promise<boolean | null>>>({})
  /** Per task, how many saves run, the lines to go back to when the last of them fails, and the answers and line ids before them. */
  const runningByTaskRef = useRef<
    Record<string, { saves: number; lines: WorkshopTask['lineItems']; countAtStart: number; shownIds: ReadonlySet<string | undefined> }>
  >({})
  const savedLinesByTaskRef = useRef<Record<string, SavedLines>>({})
  /** AUT-4067: what was typed and is not saved yet, the latest value per input, with the save that sends it. */
  const unsavedInputsRef = useRef<Record<string, { input: LineConflict; saveSeq: number }[]>>({})

  const unsavedInputs = (taskId: string) => unsavedInputsRef.current[taskId] ?? []
  const keepUnsavedInputs = (taskId: string, typed: LineConflict[], saveSeq: number) => {
    const older = unsavedInputs(taskId).filter((old) => !typed.some((input) => sameInput(input, old.input)))
    unsavedInputsRef.current[taskId] = [...older, ...typed.map((input) => ({ input, saveSeq }))]
  }

  const setTaskLineItemOverride = (taskId: string, lineItems: WorkshopTask['lineItems'] | undefined) => {
    const next = { ...overrides.current }
    if (lineItems) next[taskId] = lineItems
    else delete next[taskId]
    overrides.current = next
    setTaskLineItemOverrides(next)
  }
  const removeTaskLineItemOverride = (taskId: string) => setTaskLineItemOverride(taskId, undefined)

  /** The next save starts from the order as the server has it. */
  const forgetSaves = (taskId: string) => {
    removeTaskLineItemOverride(taskId)
    delete lineItemsVersionByTaskRef.current[taskId]
    delete saveChainByTaskRef.current[taskId]
    delete runningByTaskRef.current[taskId]
    delete savedLinesByTaskRef.current[taskId]
  }

  const renderedTask = (taskId: string) => getTasks?.().find((task) => task.id === taskId)

  const startSave = (taskId: string, linesBefore: WorkshopTask['lineItems']) => {
    const current = runningByTaskRef.current[taskId]
    const countAtStart = savedLinesByTaskRef.current[taskId]?.count ?? 0
    const running =
      current && current.saves > 0
        ? current
        : { saves: 0, lines: linesBefore, countAtStart, shownIds: new Set(linesBefore?.map((line) => line.id)) }
    running.saves += 1
    runningByTaskRef.current[taskId] = running
    return running
  }

  /** The answer of the save; one that failed below a newer edit has the answer of that edit, which contains it. */
  const saveResult = async (taskId: string, save: Promise<boolean | null>): Promise<boolean> => {
    const result = await save.catch(() => false)
    const newer = saveChainByTaskRef.current[taskId]
    return result ?? (newer && newer !== save ? saveResult(taskId, newer) : false)
  }

  /** Saves the lines of `currentTask` as `items`; true once the server has them. */
  const saveTaskLineItems = async (
    currentTask: WorkshopTask | undefined,
    taskId: string,
    items: TaskLineItemInput[],
    options: { returnLocationId?: string; isAdd?: boolean } = {},
  ): Promise<boolean> => {
    if (isLocked || !orderId) return false

    const saveSeq = (lineItemSaveSeq.current[taskId] ?? 0) + 1
    lineItemSaveSeq.current[taskId] = saveSeq

    const previousItems = overrides.current[taskId] ?? currentTask?.lineItems ?? []
    const marked = markPriceEdits(previousItems, items)
    const nextItemsForUi = buildUiLineItems(taskId, marked)
    // Read at edit time: it tells which lines the user was looking at.
    const linesPinned = overrides.current[taskId] !== undefined
    setTaskLineItemOverride(taskId, nextItemsForUi)

    // An added line stays with the entry field or the scan list; a merged quantity was never typed.
    const typedValues = options.isAdd ? [] : changedLineValues(previousItems, items)
    removeTaskLineConflicts(taskId, typedValues)
    keepUnsavedInputs(taskId, typedValues, saveSeq)
    markTaskLineItemEdit(taskId, detectLineEdit(previousItems, items))
    setTaskLineItemError(taskId, null)

    const running = startSave(taskId, previousItems)
    const saveOperation = async (): Promise<boolean | null> => {
      const expectedLineItemsVersion = pickExpectedVersion(
        lineItemsVersionByTaskRef.current[taskId],
        currentTask?.lineItemsVersion,
        linesPinned,
      )

      try {
        const saved = savedLinesByTaskRef.current[taskId]
        // Lines the running saves have created are saved lines from now on.
        const edit = {
          savedCount: running.countAtStart,
          seen: adoptSavedIds(saved, previousItems),
          next: adoptSavedIds(saved, marked),
          shownIds: running.shownIds,
        }
        const updatedOrder = await replaceTaskLineItems.mutateAsync({
          orderId,
          taskId,
          expectedLineItemsVersion,
          // A save that answered after this edit may have changed the standard fee lines.
          items: buildApiLineItemsPayload(withSavedPrices(saved, running.countAtStart, linesToSend(saved, edit))),
          returnLocationId: options.returnLocationId,
        })

        const savedTask = readSavedTask(updatedOrder, taskId)
        if (typeof savedTask?.lineItemsVersion === 'number') {
          lineItemsVersionByTaskRef.current[taskId] = savedTask.lineItemsVersion
          savedLinesByTaskRef.current[taskId] = nextSavedLines(savedLinesByTaskRef.current[taskId], savedTask.lineItems)
          running.lines = savedTask.lineItems
        }

        // A later save contains what the earlier ones typed.
        unsavedInputsRef.current[taskId] = unsavedInputs(taskId).filter((entry) => entry.saveSeq > saveSeq)
        if (lineItemSaveSeq.current[taskId] === saveSeq) removeTaskLineItemOverride(taskId)
        return true
      } catch (error: unknown) {
        if (isVersionConflict(error)) {
          // Also of the edits queued behind this save: they are not sent any more.
          const refused = unsavedInputs(taskId).map((entry) => entry.input)
          delete unsavedInputsRef.current[taskId]
          forgetSaves(taskId)
          await queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) })
          // What was typed again meanwhile is newer.
          addTaskLineConflicts(
            taskId,
            refused.filter((input) => !unsavedInputs(taskId).some((entry) => sameInput(entry.input, input))),
          )
          toast.error(
            i18n.t('taskLineItems.toast.conflictStale', { ns: 'workshop' }),
          )
          throw error
        }

        // AUT-4067: the task is gone; show the order as it is now.
        if (getErrorStatus(error) === 404) {
          delete unsavedInputsRef.current[taskId]
          forgetSaves(taskId)
          clearTaskLineConflicts(taskId)
          await queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) })
          toast.error(lineItemsErrorMessage(error, 404))
          return false
        }

        // The lines pinned below belong to the version just sent, also when no save has succeeded yet.
        lineItemsVersionByTaskRef.current[taskId] = expectedLineItemsVersion

        if (lineItemSaveSeq.current[taskId] !== saveSeq) return null

        delete unsavedInputsRef.current[taskId]
        setTaskLineItemOverride(taskId, running.lines)

        const message = lineItemsErrorMessage(error, getErrorStatus(error))
        setTaskLineItemError(taskId, message, refusedInput(previousItems, items))
        toast.error(message)
        return false
      } finally {
        running.saves -= 1
      }
    }

    const previousChain: Promise<unknown> = saveChainByTaskRef.current[taskId] ?? Promise.resolve()
    const nextChain = previousChain.then(saveOperation)
    saveChainByTaskRef.current[taskId] = nextChain
    return saveResult(taskId, nextChain)
  }

  /** An edit of the lines on screen. */
  const handleTaskLineItemsChange = (
    taskId: string,
    items: TaskLineItemInput[],
    options?: { returnLocationId?: string },
  ): Promise<boolean> => saveTaskLineItems(renderedTask(taskId), taskId, items, options)

  /** Changes the lines as they are at this moment, also when the page has not rendered them yet. */
  const updateTaskLineItems = (
    taskId: string,
    update: (lineItems: WorkshopTask['lineItems']) => TaskLineItemInput[],
  ): Promise<boolean> => {
    const cached = orderId ? queryClient.getQueryData<WorkshopOrder>(workshopKeys.order(orderId)) : undefined
    const task = cached?.tasks?.find((candidate) => candidate.id === taskId) ?? renderedTask(taskId)
    const items = update(overrides.current[taskId] ?? task?.lineItems ?? [])
    return saveTaskLineItems(task, taskId, items, { isAdd: true })
  }

  /** AUT-4827: lowers an issued part and returns the difference; throws the refusal. Resolves once the order is reloaded. */
  const reduceIssuedQuantity = async (taskId: string, input: ReduceIssuedPartLineInput): Promise<void> => {
    if (!orderId) throw new Error('No workshop order')
    // Earlier edits are saved first; one that is refused has told so itself.
    await saveChainByTaskRef.current[taskId]?.catch(() => null)
    try {
      await reduceIssued.mutateAsync({ orderId, taskId, ...input })
      // Lines pinned by an earlier refused save would keep showing the old quantity.
      forgetSaves(taskId)
    } finally {
      await queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) })
    }
  }

  const clearTaskLineItemOverrides = (taskId: string) => {
    forgetSaves(taskId)
    delete lineItemSaveSeq.current[taskId]
    delete unsavedInputsRef.current[taskId]
    clearTaskLineConflicts(taskId)
  }

  return {
    taskLineItemOverrides,
    handleTaskLineItemsChange,
    updateTaskLineItems,
    reduceIssuedQuantity,
    clearTaskLineItemOverrides,
    isReplacingLineItems: replaceTaskLineItems.isPending,
  }
}
