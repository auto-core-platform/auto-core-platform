import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchWithAuth } from '../client'
import { workshopKeys } from './keys'
import { WORKSHOP_API, parseErrorResponse } from './request'

/** A fee line of a preparation order that still needs its cost (AUT-4682). */
export interface StockPrepFeeLine {
  lineId: string
  description: string
}

const feeCostsUrl = (orderId: string) => `${WORKSHOP_API}/orders/${orderId}/fee-costs`

async function readLines(response: Response): Promise<StockPrepFeeLine[]> {
  if (!response.ok) throw await parseErrorResponse(response, 'Failed to load fee costs')
  return ((await response.json()) as { lines: StockPrepFeeLine[] }).lines
}

export function useStockPrepFeeLines(orderId: string) {
  return useQuery({
    queryKey: workshopKeys.feeCosts(orderId),
    queryFn: async () => readLines(await fetchWithAuth(feeCostsUrl(orderId))),
    // Each question starts from what is missing now.
    gcTime: 0,
  })
}

export function useSaveStockPrepFeeCosts(orderId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...workshopKeys.all, 'fee-costs-save'],
    mutationFn: async (lines: Array<{ lineId: string; cost: number }>) =>
      readLines(
        await fetchWithAuth(feeCostsUrl(orderId), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lines }),
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) }),
  })
}
