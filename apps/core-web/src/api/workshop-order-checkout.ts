import { useQuery } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import type { WorkshopOrder } from '@/api/types'

export type WorkshopOrderCheckout = components['schemas']['WorkshopOrderCheckoutDto']

export async function fetchWorkshopOrderCheckout(orderId: string): Promise<WorkshopOrderCheckout> {
  const response = await fetchWithAuth(`/api/invoices/workshop-orders/${orderId}/checkout`)
  if (!response.ok) await throwHttpError(response, i18n.t('finance:checkout.failed'))
  return response.json() as Promise<WorkshopOrderCheckout>
}

export const workshopOrderCheckoutKeys = {
  /** A change of the order, its invoices or the handover asks again. */
  preview: (order: WorkshopOrder) =>
    [
      'workshop-order-checkout',
      order.id,
      order.updatedAt,
      order.status,
      (order.invoices ?? []).map((invoice) => `${invoice.id}:${invoice.status}`).join(),
      order.vehicle_handed_over_at ?? null,
    ] as const,
}

export function useWorkshopOrderCheckoutPreview(order: WorkshopOrder, enabled: boolean) {
  return useQuery<WorkshopOrderCheckout>({
    enabled,
    queryKey: workshopOrderCheckoutKeys.preview(order),
    staleTime: 0,
    queryFn: () => fetchWorkshopOrderCheckout(order.id),
  })
}
