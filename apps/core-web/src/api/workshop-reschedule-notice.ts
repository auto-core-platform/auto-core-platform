import { useMutation, useQuery } from '@tanstack/react-query'
import { throwApiResponseError } from '@/api/api-error'
import { fetchWithAuth } from '@/api/client'
import { workshopKeys } from '@/api/workshop/keys'
import type { components } from '@/api/generated/openapi'

export type RescheduleNoticeDecision = components['schemas']['RecordRescheduleNoticeDto']['decision']

/** How the customer is told that their appointment moved: email, phone call or not needed (AUT-2078). */
export async function recordWorkshopRescheduleNotice(
  orderId: string,
  decision: RescheduleNoticeDecision,
): Promise<void> {
  const response = await fetchWithAuth(`/api/workshop/orders/${orderId}/reschedule-notice`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ decision }),
  })
  if (!response.ok) await throwApiResponseError(response, 'Recording the customer notice failed')
}

export const workshopRescheduleNoticeKey = ['workshop', 'order', 'reschedule-notice'] as const

/** Records the advisor's choice; the planner and the order history refetch afterwards. */
export function useRecordRescheduleNotice() {
  return useMutation({
    mutationKey: workshopRescheduleNoticeKey,
    mutationFn: ({ orderId, decision }: { orderId: string; decision: RescheduleNoticeDecision }) =>
      recordWorkshopRescheduleNotice(orderId, decision),
  })
}

export type RescheduleNoticeStatus = components['schemas']['WorkshopRescheduleNoticeStatusDto']

async function fetchRescheduleNoticeStatus(orderId: string): Promise<RescheduleNoticeStatus> {
  const response = await fetchWithAuth(`/api/workshop/orders/${orderId}/reschedule-notice/status`)
  if (!response.ok) await throwApiResponseError(response, 'Loading the customer notice failed')
  return (await response.json()) as RescheduleNoticeStatus
}

/** Never cached: whether there is still something to tell changes with every move (AUT-4147). */
export function useRescheduleNoticeStatus(orderId: string | null) {
  return useQuery({
    queryKey: workshopKeys.rescheduleNoticeStatus(orderId),
    queryFn: () => fetchRescheduleNoticeStatus(orderId!),
    enabled: orderId !== null,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  })
}
