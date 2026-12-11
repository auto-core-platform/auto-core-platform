import { throwApiResponseError } from '@/api/api-error'
import { fetchWithAuth } from '@/api/client'
import type { components } from '@/api/generated/openapi'

export type WorkshopAppointmentConfirmation = components['schemas']['WorkshopAppointmentConfirmationDto']

/** Queues the appointment confirmation mail of a scheduled order (AUT-2079). */
export async function sendWorkshopAppointmentConfirmation(orderId: string): Promise<WorkshopAppointmentConfirmation> {
  const response = await fetchWithAuth(`/api/workshop/orders/${orderId}/appointment-confirmation`, {
    method: 'POST',
  })
  if (!response.ok) await throwApiResponseError(response, 'Appointment confirmation failed')
  return (await response.json()) as WorkshopAppointmentConfirmation
}
