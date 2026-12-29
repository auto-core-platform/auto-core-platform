import { useQuery } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { CostBearer } from './types'
import type { components } from './generated/openapi'
import { workshopKeys } from './workshop/keys'

export type PayerAvailability = components['schemas']['PayerAvailabilityDto']

export type PaidByThirdParty = Extract<CostBearer, 'WARRANTY' | 'GOODWILL'>

/** AUT-3911: whether a warranty or goodwill payer is on file, asked while the intake is open. */
export function usePayerAvailability(bearer: PaidByThirdParty | null, vehicleId: string | undefined) {
  return useQuery({
    queryKey: workshopKeys.payerAvailability(bearer, vehicleId),
    enabled: bearer !== null,
    // The payer may have been added in the settings a moment ago.
    staleTime: 0,
    queryFn: async (): Promise<PayerAvailability> => {
      const query = new URLSearchParams({ cost_bearer: bearer!, ...(vehicleId ? { vehicle_id: vehicleId } : {}) })
      const response = await fetchWithAuth(`/api/invoices/payer-availability?${query}`)
      if (!response.ok) throw await parseHttpError(response, 'Failed to check the payer')
      return (await response.json()) as PayerAvailability
    },
  })
}
