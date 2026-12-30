import { useMutation, useQueryClient } from '@tanstack/react-query'
import { fetchWithAuth } from '@/api/client'
import type { components } from '@/api/generated/openapi'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import type { VehicleSale } from '@/api/vehicle-stock'
import { vehicleStockKeys } from '@/api/vehicle-stock'
import { vehicleKeys } from '@/api/vehicles'

export type VehicleSaleFinancingInput = components['schemas']['UpsertVehicleSaleFinancingDto']
export type VehicleSaleFinancingKind = VehicleSaleFinancingInput['kind']
export type VehicleSaleFinancingState = VehicleSaleFinancingInput['state']

/** Who finances a sale besides the customer's own money (AUT-4600); null for a sale paid with own money. */
export type VehicleSaleFinancing = {
  kind: VehicleSaleFinancingKind
  state: VehicleSaleFinancingState
  bank_name: string | null
  financed_amount: string | number | null
  driver_customer_id: string | null
  driver: { id: string; type: 'PRIVATE' | 'COMPANY'; first_name: string; last_name: string; company_name: string | null } | null
  contract_number: string | null
  approval_valid_until: string | null
  contract_ends_on: string | null
  planned_handover_on: string | null
  /** What the invoice recipient still owes, and what the bank still owes. */
  /** Null, like the bank's part before the invoice, while the loan on the trade-in has no amount. */
  customer_open: string | null
  bank_open: string | null
  approval_expires_before_handover: boolean
}

/** Sets the financing, or removes it with `null` (the customer pays everything). */
export function useSaveVehicleSaleFinancing(saleId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'sale', 'financing'],
    mutationFn: async (input: VehicleSaleFinancingInput | null) => {
      const response = await fetchWithAuth(`/api/vehicle-sales/${saleId}/financing`, {
        method: input ? 'PUT' : 'DELETE',
        ...(input ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) } : {}),
      })
      if (!response.ok) await throwHttpError(response, i18n.t('vehicleStock:sale.financing.failed'))
      return response.json() as Promise<VehicleSale>
    },
    onSuccess: (sale) => {
      queryClient.setQueryData(vehicleStockKeys.sale(sale.id), sale)
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
      void queryClient.invalidateQueries({ queryKey: vehicleKeys.all })
    },
  })
}
