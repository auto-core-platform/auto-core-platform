import { useQuery } from '@tanstack/react-query'

import { fetchWithAuth } from '@/api/client'
import type { components } from '@/api/generated/openapi'
import { workshopKeys } from '@/api/workshop/keys'
import { parseErrorResponse, WORKSHOP_API } from '@/api/workshop/request'

export type DeductionAccount = components['schemas']['WorkshopDeductionAccountDto']

/** Revenue accounts a deduction line can be booked on. */
export function useDeductionAccounts(enabled: boolean) {
  return useQuery({
    queryKey: workshopKeys.deductionAccounts(),
    enabled,
    queryFn: async (): Promise<DeductionAccount[]> => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/deduction-accounts`)
      if (!response.ok) throw await parseErrorResponse(response, 'Failed to load revenue accounts')
      return response.json()
    },
  })
}
