import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { parseHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { vehicleKeys } from './vehicles'
import { vehicleStockKeys, type VehicleSale } from './vehicle-stock'

export type VehicleSaleNovaProposal = components['schemas']['VehicleSaleNovaProposalDto']
export type SaveVehicleSaleNova = components['schemas']['SaveVehicleSaleNovaDto']

async function readJson<T>(response: Response, fallback: string): Promise<T> {
  if (!response.ok) throw await parseHttpError(response, fallback)
  return response.json() as Promise<T>
}

/** AUT-4555: what the NoVA dialog starts with; read again on every opening. */
export function useVehicleSaleNovaProposal(saleId: string) {
  return useQuery({
    queryKey: [...vehicleStockKeys.sale(saleId), 'nova-proposal'],
    queryFn: async () =>
      readJson<VehicleSaleNovaProposal>(await fetchWithAuth(`/api/vehicle-sales/${saleId}/nova-line`), 'Failed to load NoVA'),
    gcTime: 0,
  })
}

/** Both writes answer with the sale and its new totals. */
function useNovaLineMutation<T>(saleId: string, request: (input: T) => Promise<Response>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'sale', 'nova-line'],
    mutationFn: async (input: T) => readJson<VehicleSale>(await request(input), 'Failed to save NoVA'),
    onSuccess: async (sale) => {
      // A reload still running from the save before would put the old positions back.
      await queryClient.cancelQueries({ queryKey: vehicleStockKeys.sale(saleId) })
      queryClient.setQueryData(vehicleStockKeys.sale(saleId), sale)
      void queryClient.invalidateQueries({ queryKey: vehicleKeys.all })
    },
  })
}

export function useSaveVehicleSaleNova(saleId: string) {
  return useNovaLineMutation(saleId, (data: SaveVehicleSaleNova) =>
    fetchWithAuth(`/api/vehicle-sales/${saleId}/nova-line`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  )
}

/** "The old amount stays": it is checked against what the sale holds today. */
export function useConfirmVehicleSaleNova(saleId: string) {
  return useNovaLineMutation(saleId, () => fetchWithAuth(`/api/vehicle-sales/${saleId}/nova-line/confirm`, { method: 'POST' }))
}
