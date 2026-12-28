import { useQuery } from '@tanstack/react-query'
import { throwApiResponseError } from '@/api/api-error'
import { fetchWithAuth } from '@/api/client'
import type { components } from '@/api/generated/openapi'

export type WorkshopCustomerContact = components['schemas']['WorkshopCustomerContactDto']
export type CustomerContactOutcome = components['schemas']['RecordCustomerContactDto']['outcome']

const contactPath = (orderId: string) => `/api/workshop/orders/${orderId}/customer-contact`

const customerContactKeys = {
  order: (orderId: string) => ['workshop', 'customer-contact', orderId] as const,
}

/** Phone number and email availability; loaded only while the contact dialog is open (AUT-3756). */
export function useWorkshopCustomerContact(orderId: string) {
  return useQuery({
    queryKey: customerContactKeys.order(orderId),
    queryFn: async (): Promise<WorkshopCustomerContact> => {
      const response = await fetchWithAuth(contactPath(orderId))
      if (!response.ok) await throwApiResponseError(response, 'Loading the customer contact failed')
      return (await response.json()) as WorkshopCustomerContact
    },
    staleTime: 0,
  })
}

export async function recordWorkshopCustomerContact(orderId: string, outcome: CustomerContactOutcome): Promise<void> {
  const response = await fetchWithAuth(contactPath(orderId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ outcome }),
  })
  if (!response.ok) await throwApiResponseError(response, 'Recording the call failed')
}

export async function sendWorkshopCustomerContactEmail(orderId: string): Promise<void> {
  const response = await fetchWithAuth(`${contactPath(orderId)}/email`, { method: 'POST' })
  if (!response.ok) await throwApiResponseError(response, 'Sending the customer email failed')
}
