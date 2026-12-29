import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { throwApiResponseError } from '@/api/api-error'
import { fetchWithAuth } from '@/api/client'
import { workshopKeys } from '@/api/workshop/keys'
import type { components } from '@/api/generated/openapi'

export type AppointmentMailPreview = components['schemas']['WorkshopAppointmentMailPreviewDto']

/** A visit that is being booked (confirmation), or the pending "moved" notice of an order. */
export type AppointmentMailRequest =
  | { kind: 'confirmation'; body: components['schemas']['PreviewAppointmentConfirmationDto'] }
  | { kind: 'reschedule'; orderId: string }

/** The subject and text the server would send now (AUT-4132). */
export async function fetchAppointmentMailPreview(request: AppointmentMailRequest): Promise<AppointmentMailPreview> {
  const response =
    request.kind === 'reschedule'
      ? await fetchWithAuth(`/api/workshop/orders/${request.orderId}/reschedule-notice/preview`)
      : await fetchWithAuth('/api/workshop/appointment-confirmation/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request.body),
        })
  if (!response.ok) await throwApiResponseError(response, 'Mail preview failed')
  return (await response.json()) as AppointmentMailPreview
}

/** Never cached: the text follows the form and the order as they are now. */
export function useAppointmentMailPreview(request: AppointmentMailRequest) {
  return useQuery({
    queryKey: workshopKeys.appointmentMailPreview(request),
    queryFn: () => fetchAppointmentMailPreview(request),
    // The text shown so far stays until the one for a changed form arrives.
    placeholderData: keepPreviousData,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  })
}
