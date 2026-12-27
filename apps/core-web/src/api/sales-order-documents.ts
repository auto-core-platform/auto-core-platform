import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'

export type SalesOrderDocumentKind = 'pick-list' | 'delivery-note' | 'order-confirmation'

/** On-demand PDF of a sales order; nothing is stored or booked. */
export async function downloadSalesOrderDocument(orderId: string, kind: SalesOrderDocumentKind): Promise<Blob> {
  const response = await fetchWithAuth(`/api/sales-orders/${orderId}/document/${kind}`, {
    headers: { Accept: 'application/pdf' },
    cache: 'no-store',
  })
  if (!response.ok) await throwHttpError(response)
  return response.blob()
}
