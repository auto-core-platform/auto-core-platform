import { throwApiResponseError } from '@/api/api-error'
import { fetchWithAuth } from '@/api/client'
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
