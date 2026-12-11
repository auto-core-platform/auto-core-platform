import { throwApiResponseError } from '@/api/api-error'
import { fetchWithAuth } from '@/api/client'
import type { components } from '@/api/generated/openapi'

export type WorkshopReadyEmailNotice = components['schemas']['WorkshopReadyEmailNoticeDto']

export async function resendWorkshopReadyEmail(orderId: string): Promise<WorkshopReadyEmailNotice> {
  const response = await fetchWithAuth(`/api/workshop/orders/${orderId}/ready-email/resend`, {
    method: 'POST',
  })
  if (!response.ok) await throwApiResponseError(response, 'Ready email resend failed')
  return (await response.json()) as WorkshopReadyEmailNotice
}

/** Records that the advisor told the customer by phone that the car is ready (AUT-2028). */
export async function recordWorkshopReadyPhoneInformed(orderId: string): Promise<void> {
  const response = await fetchWithAuth(`/api/workshop/orders/${orderId}/ready-email/phone-informed`, {
    method: 'POST',
  })
  if (!response.ok) await throwApiResponseError(response, 'Recording the phone notification failed')
}
