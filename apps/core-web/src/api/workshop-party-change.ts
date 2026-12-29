import { useQuery } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
// From the key file itself: tests that mock `@/api/workshop` keep the real keys.
import { workshopKeys } from './workshop/keys'

export type PartyChangeStatus = components['schemas']['WorkshopOrderPartyChangeStatusDto']

/** Whether customer and vehicle of the order can still be changed, and why not (AUT-4030). */
export const usePartyChangeStatus = (orderId: string, enabled: boolean) =>
  useQuery<PartyChangeStatus>({
    queryKey: workshopKeys.partyChange(orderId),
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/workshop/orders/${orderId}/party-change`)
      if (!response.ok) throw await parseHttpError(response)
      return response.json()
    },
    enabled,
    // A signature or a sent estimate locks it: never offer from an old answer.
    gcTime: 0,
  })
