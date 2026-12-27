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

export type WorkshopVehicleHandover = components['schemas']['WorkshopOrderHandoverDto']

/** Takes the handover back (AUT-3750). Idempotent. */
export async function revertWorkshopVehicleHandover(orderId: string): Promise<void> {
  const response = await fetchWithAuth(`/api/workshop/orders/${orderId}/handover`, { method: 'DELETE' })
  if (!response.ok) await throwApiResponseError(response, 'Reverting the vehicle handover failed')
}

/** The customer took the car (AUT-2650). Idempotent: a repeated call returns the first handover. */
export async function handOverWorkshopVehicle(
  orderId: string,
  safetyDefectAnswer?: components['schemas']['SafetyDefectAnswerDto'],
): Promise<WorkshopVehicleHandover> {
  const response = await fetchWithAuth(`/api/workshop/orders/${orderId}/handover`, {
    method: 'POST',
    ...(safetyDefectAnswer
      ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ safetyDefectAnswer }) }
      : {}),
  })
  if (!response.ok) await throwApiResponseError(response, 'Recording the vehicle handover failed')
  return (await response.json()) as WorkshopVehicleHandover
}
