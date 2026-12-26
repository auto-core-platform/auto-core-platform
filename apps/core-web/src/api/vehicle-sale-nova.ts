import { useMutation, useQuery } from '@tanstack/react-query'

import { parseHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { useStoreWrittenSale, vehicleStockKeys, type VehicleSale } from './vehicle-stock'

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

export function useSaveVehicleSaleNova(saleId: string) {
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'sale', 'nova-line'],
    mutationFn: async (data: SaveVehicleSaleNova) =>
      readJson<VehicleSale>(
        await fetchWithAuth(`/api/vehicle-sales/${saleId}/nova-line`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        }),
        'Failed to save NoVA',
      ),
    onSuccess: useStoreWrittenSale(saleId),
  })
}

/** "The old amount stays": it is checked against what the sale holds today. */
export function useConfirmVehicleSaleNova(saleId: string) {
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'sale', 'nova-confirm'],
    mutationFn: async () =>
      readJson<VehicleSale>(await fetchWithAuth(`/api/vehicle-sales/${saleId}/nova-line/confirm`, { method: 'POST' }), 'Failed to save NoVA'),
    onSuccess: useStoreWrittenSale(saleId),
  })
}
