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
import { getErrorCode, getErrorMessage, getErrorStatus } from '@/lib/error-utils'
import { isSumTooLargeError, LINE_SUM_TOO_LARGE, type LineItemSaveFailure } from '@/components/workshop/task-line-item-limits'
import { i18n } from '@/lib/i18n'

export interface TaskLineItemInput {
  id?: string
  type: WorkshopLineItemType
  itemNo: string
  description: string
  qty: number
  unitPrice: number
  laborOperationId?: string | null
  standardAw?: number | null
  actualHours?: number | null
  internalCostRate?: number | null
  catalogItemId?: string | null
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
    laborOperationId: item.laborOperationId,
    standardAw: item.standardAw ?? null,
    actualHours: item.actualHours ?? null,
    internalCostRate: item.internalCostRate ?? null,
    catalogItemId: item.catalogItemId ?? null,
  }))
}

function isClientTempLineItemId(id: string): boolean {
  return id.startsWith('tmp-') || id.startsWith('li-')
}

export function buildApiLineItemsPayload(
  items: TaskLineItemInput[],
): ReplaceWorkshopTaskLineItemPayload[] {
  return items.map(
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
      }

      if (id && !isClientTempLineItemId(id)) {
        payload.id = id
      } else if (type === 'PART' && catalogItemId) {
        // Only new lines send the stock link; saved lines keep theirs on the server.
        payload.catalogItemId = catalogItemId
      }

      return payload
    },
  )
}

function readTaskLineItemsVersion(
  updatedOrder: WorkshopOrder,
  taskId: string,
): number | undefined {
  const nextVersion = updatedOrder.tasks?.find((task) => task.id === taskId)
    ?.lineItemsVersion
  return typeof nextVersion === 'number' ? nextVersion : undefined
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
  const saveChainByTaskRef = useRef<Record<string, Promise<LineItemSaveFailure | undefined>>>({})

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
  ): Promise<LineItemSaveFailure | undefined> => {
    if (isLocked || !orderId) return undefined

    const saveSeq = (lineItemSaveSeq.current[taskId] ?? 0) + 1
    lineItemSaveSeq.current[taskId] = saveSeq

    const currentTasks = getTasks?.() ?? []
    const currentTask = currentTasks.find((task) => task.id === taskId)
    const previousItems = currentTask?.lineItems ?? []
    const nextItemsForUi = buildUiLineItems(taskId, items)

    setTaskLineItemOverrides((previous) => ({
      ...previous,
      [taskId]: nextItemsForUi,
    }))

    const saveOperation = async (): Promise<LineItemSaveFailure | undefined> => {
      const expectedLineItemsVersion =
        lineItemsVersionByTaskRef.current[taskId] ??
        currentTask?.lineItemsVersion ??
        0

      try {
        const updatedOrder = await replaceTaskLineItems.mutateAsync({
          orderId,
          taskId,
          expectedLineItemsVersion,
          items: buildApiLineItemsPayload(items),
        })

        const nextVersion = readTaskLineItemsVersion(updatedOrder, taskId)
        if (typeof nextVersion === 'number') {
          lineItemsVersionByTaskRef.current[taskId] = nextVersion
        }

        if (lineItemSaveSeq.current[taskId] !== saveSeq) return undefined

        removeTaskLineItemOverride(taskId)
        return undefined
      } catch (error: unknown) {
        const status = getErrorStatus(error)

        if (status === 409) {
          delete lineItemsVersionByTaskRef.current[taskId]
          delete saveChainByTaskRef.current[taskId]
          removeTaskLineItemOverride(taskId)
          await queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) })
          toast.error(
            i18n.t('taskLineItems.toast.conflictStale', { ns: 'workshop' }),
          )
          throw error
        }

        if (lineItemSaveSeq.current[taskId] !== saveSeq) return undefined

        // Totals and checkout always show the saved lines; the editor keeps the refused lines as its draft (refused-line-drafts).
        setTaskLineItemOverrides((previous) => ({
          ...previous,
          [taskId]: previousItems,
        }))

        // Order total above the cap: no toast, the editor says so at the table.
        if (isSumTooLargeError(status, getErrorCode(error))) {
          return LINE_SUM_TOO_LARGE
        }

        const fallbackMessage =
          status === 400
            ? i18n.t('taskLineItems.toast.invalidLineItems', { ns: 'workshop' })
            : i18n.t('taskLineItems.toast.updateFailed', { ns: 'workshop' })

        toast.error(getErrorMessage(error, fallbackMessage))
        return undefined
      }
    }

    const previousChain: Promise<unknown> =
      saveChainByTaskRef.current[taskId] ?? Promise.resolve()
    const nextChain = previousChain.then(saveOperation)
    saveChainByTaskRef.current[taskId] = nextChain
    return nextChain.catch(() => undefined)
  }

  const clearTaskLineItemOverrides = (taskId: string) => {
    removeTaskLineItemOverride(taskId)
    delete lineItemSaveSeq.current[taskId]
    delete lineItemsVersionByTaskRef.current[taskId]
    delete saveChainByTaskRef.current[taskId]
  }

  return {
    taskLineItemOverrides,
    handleTaskLineItemsChange,
    clearTaskLineItemOverrides,
    isReplacingLineItems: replaceTaskLineItems.isPending,
  }
}
