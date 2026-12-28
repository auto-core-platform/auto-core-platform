import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'

import { parseHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type {
  AnswerWarrantyApprovalPayload,
  ApplyWarrantyApprovalPayload,
  CreateWarrantyApprovalPayload,
  WarrantyApproval,
  WarrantyApprovalListResponse,
  WarrantyClaim,
  WorkshopOrder,
} from './types'
import { warrantyClaimKeys } from './warranty-claims'
import { workshopKeys } from './workshop/keys'

export const warrantyApprovalKeys = {
  /** Under the order detail, so whatever refreshes the order refreshes its requests too. */
  list: (orderId: string) => [...workshopKeys.order(orderId), 'warranty-approvals'] as const,
  /** The requests as calculated from this state of the order. */
  forOrder: (orderId: string, order: WorkshopOrder | undefined) =>
    [...warrantyApprovalKeys.list(orderId), order ? orderRevision(order) : ''] as const,
}

/**
 * What the server calculates hints, shares and covered lines from. A line save only writes the new order into the
 * cache, so the requests are read again whenever this changes.
 */
function orderRevision(order: WorkshopOrder): string {
  return JSON.stringify([
    order.status,
    order.updatedAt,
    (order.tasks ?? []).map((task) => [
      task.id,
      task.status,
      task.lineItemsVersion,
      (task.lineItems ?? []).map((line) => [
        line.id,
        line.type,
        line.qty,
        line.unitPrice,
        line.lineDiscountPercent,
        line.lineDiscountAmount,
        line.partExecutionStatus,
      ]),
    ]),
  ])
}

const approvalsUrl = (orderId: string) => `/api/workshop/orders/${orderId}/warranty-approvals`

async function send<T>(url: string, fallback: string, method: string, body?: unknown): Promise<T> {
  const response = await fetchWithAuth(url, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!response.ok) throw await parseHttpError(response, fallback)
  return (await response.json()) as T
}

export function useWarrantyApprovals(orderId: string, order?: WorkshopOrder) {
  return useQuery({
    queryKey: warrantyApprovalKeys.forOrder(orderId, order),
    queryFn: async () => {
      const response = await fetchWithAuth(approvalsUrl(orderId))
      if (!response.ok) throw await parseHttpError(response, 'Failed to load approval requests')
      return (await response.json()) as WarrantyApprovalListResponse
    },
    enabled: Boolean(orderId),
    staleTime: 0,
    // Keep showing the requests of the same order while its new state is read.
    placeholderData: (previous, previousQuery) =>
      previousQuery && previousQuery.queryKey[2] === orderId ? previous : undefined,
  })
}

/** Every change of a request can change the order lines and the claims, so all three are read again. */
function refresh(queryClient: QueryClient, orderId: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: warrantyApprovalKeys.list(orderId) }),
    queryClient.invalidateQueries({ queryKey: warrantyClaimKeys.lists(orderId) }),
    queryClient.invalidateQueries({ queryKey: workshopKeys.all }),
  ])
}

export function useCreateWarrantyApproval(orderId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['warranty-approval', 'create'],
    mutationFn: (payload: CreateWarrantyApprovalPayload) =>
      send<WarrantyApproval>(approvalsUrl(orderId), 'Failed to create the approval request', 'POST', payload),
    // Also after a failure: the server may have applied it before the answer was lost.
    onSettled: () => refresh(queryClient, orderId),
  })
}

export function useAnswerWarrantyApproval(orderId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['warranty-approval', 'answer'],
    mutationFn: ({ requestId, payload }: { requestId: string; payload: AnswerWarrantyApprovalPayload }) =>
      send<WarrantyApproval>(`${approvalsUrl(orderId)}/${requestId}/answer`, 'Failed to save the answer', 'PUT', payload),
    onSettled: () => refresh(queryClient, orderId),
  })
}

export function useApplyWarrantyApproval(orderId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['warranty-approval', 'apply'],
    mutationFn: ({ requestId, restPayer }: { requestId: string } & ApplyWarrantyApprovalPayload) =>
      send<WarrantyApproval>(`${approvalsUrl(orderId)}/${requestId}/apply`, 'Failed to update the order lines', 'POST', {
        restPayer,
      }),
    onSettled: () => refresh(queryClient, orderId),
  })
}

export function useCreateClaimFromApproval(orderId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['warranty-approval', 'create-claim'],
    mutationFn: (requestId: string) =>
      send<WarrantyClaim>(`${approvalsUrl(orderId)}/${requestId}/claim`, 'Failed to create the claim', 'POST'),
    onSettled: () => refresh(queryClient, orderId),
  })
}
