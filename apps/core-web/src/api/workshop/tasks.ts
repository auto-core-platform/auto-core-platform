import { useMutation, useQueryClient } from '@tanstack/react-query'
import { isWorkshopTaskStatusUpdateOptimisticEligible } from '@/features/interaction/workshop-task-update-eligibility'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { optimisticMutationOptions } from '@/lib/optimistic-mutation'
import { withCreditLimitReason } from '@/features/workshop/credit-limit'
import { fetchWithAuth } from '../client'
import type { CostBearer, WorkshopLineItemType, WorkshopOrder, WorkshopTaskStatus } from '../types'
import type { components } from '../generated/openapi'
import { reloadAfterPayerChange } from './payer-change'
import { VEHICLE_NOTICES_QUERY_ROOT } from '../vehicle-notice-query-root'
import { workshopKeys } from './keys'
import { normalizeOrder } from './normalize-order'
import { WORKSHOP_API, parseErrorResponse, type WorkshopApiError } from './request'

export const useCreateWorkshopTask = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ orderId, title, isPickerl }: { orderId: string; title: string; isPickerl?: boolean }) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, ...(isPickerl && { isPickerl }) }),
      })
      if (!response.ok) throw new Error('Failed to create task')
      return response.json()
    },
    onSuccess: (_task, { orderId }) => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) })
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
    },
  })
}

export type UpdateWorkshopTaskVariables = {
  orderId: string
  taskId: string
  title?: string
  status?: WorkshopTaskStatus
  mechanicNotes?: string
  /** AUT-4382: the notes the edit started from; a save over newer ones is refused. */
  expectedMechanicNotes?: string
  costBearer?: CostBearer
  /** AUT-3886: true makes the task mandatory on estimates sent from now on. */
  isMandatory?: boolean
  /** AUT-4587: chosen payer of a warranty or goodwill task; null = the proposal. */
  payerCustomerId?: string | null
  /** AUT-4749: what happens to the prices when cost bearer or payer change. */
  priceDecision?: components['schemas']['WorkshopPriceDecisionDto']
  /** AUT-4204: the claim the task is billed for. */
  warrantyClaimId?: string
  /** AUT-2023: reason to complete the order although its estimate was not approved. */
  estimateOverrideReason?: string
  /** AUT-2624: true sends the ready email to the confirmed address when this update completes the order. */
  notifyCustomer?: boolean
  /** AUT-3197: answer to "Kunde informiert?" when this update completes an order with open safety defects. */
  safetyDefectAnswer?: components['schemas']['SafetyDefectAnswerDto']
  /** AUT-4739: own mechanic of the task; null = the mechanic of the order. */
  mechanicId?: string | null
  /** AUT-3185: true ends the time a mechanic still has running on the task. */
  endOpenLabor?: boolean
}

function patchWorkshopOrderTask(
  order: WorkshopOrder,
  taskId: string,
  status: WorkshopTaskStatus,
): WorkshopOrder {
  return {
    ...order,
    tasks: (order.tasks ?? []).map((task) =>
      task.id === taskId ? { ...task, status, done: status === 'DONE' } : task,
    ),
  }
}

export const updateWorkshopTaskOptimistic = optimisticMutationOptions<
  WorkshopOrder,
  UpdateWorkshopTaskVariables
>({
  queryKey: (variables) => workshopKeys.detail(variables.orderId),
  mutationKey: [...workshopKeys.all, 'task-status'],
  entityId: ({ taskId }) => taskId,
  shouldOptimistic: isWorkshopTaskStatusUpdateOptimisticEligible,
  apply: (order, { taskId, status }) =>
    status === undefined ? order : patchWorkshopOrderTask(order, taskId, status),
  revert: (order, { taskId }, snapshot) => {
    const previous = (snapshot.tasks ?? []).find((task) => task.id === taskId)
    if (!previous) return order
    return patchWorkshopOrderTask(order, taskId, previous.status)
  },
})

export const useUpdateWorkshopTask = () => {
  const queryClient = useQueryClient()
  return useMutation({
    ...updateWorkshopTaskOptimistic,
    mutationFn: (variables: UpdateWorkshopTaskVariables) =>
      withCreditLimitReason(async (credit) => {
        const { orderId, taskId, ...body } = variables
        const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/tasks/${taskId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...body, ...credit }),
        })
        if (!response.ok) {
          // AUT-4382: a refused notes save means the page shows old notes; reload them.
          if (response.status === 409 && variables.expectedMechanicNotes !== undefined) {
            void queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId) })
            void queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) })
          }
          // AUT-4067: the task is gone; show the order as it is now.
          if (response.status === 404) void queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId) })
          // AUT-4749: the task moved on since the prices were shown; show its current state.
          if (response.status === 409 && variables.priceDecision) void reloadAfterPayerChange(queryClient, orderId)
          throw await parseErrorResponse(response, 'Failed to update task')
        }
        const json = await response.json()
        return normalizeOrder(json)
      }),
    onSuccess: (_order, variables) => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      // Finishing the last task finishes the order; the user may be back on the board before the save answers.
      void queryClient.invalidateQueries({ queryKey: workshopKeys.boardActive() })
      if (variables.mechanicId !== undefined) {
        // AUT-4739: the save is done once the reloaded order shows it; ended time changes the clocked entries too.
        void queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
        void queryClient.invalidateQueries({ queryKey: workshopKeys.taskLaborEntries(variables.orderId, variables.taskId) })
        return queryClient.invalidateQueries({ queryKey: workshopKeys.detail(variables.orderId) })
      }
      if (variables.costBearer !== undefined || variables.payerCustomerId !== undefined) {
        queryClient.invalidateQueries({ queryKey: workshopKeys.detail(variables.orderId) })
        // AUT-4587: both change who is billed how much (the detail above holds the payer options).
        queryClient.invalidateQueries({ queryKey: workshopKeys.orderCostBearers(variables.orderId) })
        return
      }
      if (variables.status === undefined) {
        const mergeNotes = (current: WorkshopOrder | undefined): WorkshopOrder | undefined => {
          if (!current) return current
          return {
            ...current,
            tasks: current.tasks?.map((task) =>
              task.id === variables.taskId
                ? { ...task, title: variables.title ?? task.title, mechanicNotes: variables.mechanicNotes ?? task.mechanicNotes }
                : task,
            ),
          }
        }
        queryClient.setQueryData(workshopKeys.detail(variables.orderId), mergeNotes)
        queryClient.setQueryData(workshopKeys.order(variables.orderId), mergeNotes)
      }
    },
  })
}

export const useDeleteWorkshopTask = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ orderId, taskId }: { orderId: string; taskId: string }) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/tasks/${taskId}`, {
        method: 'DELETE',
      })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.workshop.deleteTaskFailed'))
      }
      const json = await response.json()
      return normalizeOrder(json)
    },
    onSuccess: (order) => {
      // Deleting a campaign task releases its planned notice.
      queryClient.invalidateQueries({ queryKey: VEHICLE_NOTICES_QUERY_ROOT })
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      queryClient.setQueryData(workshopKeys.order(order.id), order)
    },
    onSettled: (_order, _error, { orderId }) => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) })
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
    },
  })
}

export type ReplaceWorkshopTaskLineItemPayload = {
  id?: string
  /** AUT-4068: fixed key of a new line; the server creates the line with it as id. */
  clientKey?: string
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
  standardTimeSource?: 'VEHICLE' | 'GENERAL' | 'CHOSEN'
  standardTimeFitmentId?: string
  standardFeeId?: string
  grossUnitPrice?: number | null
  deductionReason?: string
  revenueGroupId?: number
  isFixedPrice?: boolean
  taxRate?: number
  taxReason?: string | null
  lineDiscountPercent?: number
  lineDiscountAmount?: number
  priceSource?: components['schemas']['PriceSource']
}

export const useReplaceWorkshopTaskLineItems = () => {
  const queryClient = useQueryClient()
  return useMutation<
    WorkshopOrder,
    WorkshopApiError,
    {
      orderId: string
      taskId: string
      expectedLineItemsVersion: number
      items: ReplaceWorkshopTaskLineItemPayload[]
      returnLocationId?: string
    }
  >({
    mutationKey: workshopKeys.taskLineItemsSave(),
    mutationFn: async ({
      orderId,
      taskId,
      expectedLineItemsVersion,
      items,
      returnLocationId,
    }) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/tasks/${taskId}/line-items`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedLineItemsVersion,
          items,
          ...(returnLocationId ? { returnLocationId } : {}),
        }),
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to update task line items')
      }
      const json = await response.json()
      return normalizeOrder(json)
    },
    onSuccess: (order) => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      queryClient.setQueryData(workshopKeys.order(order.id), order)
    },
  })
}
