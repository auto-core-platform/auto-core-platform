import { useQuery } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'

export type LinkableVehiclePurchase = components['schemas']['LinkableVehiclePurchaseDto']

/** A saved bill has its own company on the server, a new one names the picked one. */
export type LinkableVehicleScope = { invoiceId?: string; legalEntityId?: string }

/** Same root as `purchaseInvoiceKeys.all`: posting or cancelling a bill changes which cars are still open. */
const linkableVehicleKey = (vendorId: string | undefined, scope: LinkableVehicleScope) =>
  ['purchase-invoices', 'linkable-vehicles', vendorId, scope.invoiceId, scope.legalEntityId] as const

/** AUT-4881: received car purchases of the supplier that a line of a bill can name. */
export function useLinkableVehiclePurchases(vendorId: string | undefined, scope: LinkableVehicleScope) {
  return useQuery<LinkableVehiclePurchase[]>({
    // A car can be received in another tab at any time, so every opening of a form reads the list again.
    staleTime: 0,
    queryKey: linkableVehicleKey(vendorId, scope),
    queryFn: async () => {
      const search = new URLSearchParams()
      if (scope.invoiceId) search.set('invoiceId', scope.invoiceId)
      if (scope.legalEntityId) search.set('legalEntityId', scope.legalEntityId)
      const res = await fetchWithAuth(`/api/vendors/${vendorId}/vehicle-purchases?${search}`)
      if (!res.ok) await throwHttpError(res)
      return res.json()
    },
    enabled: Boolean(vendorId),
  })
}
