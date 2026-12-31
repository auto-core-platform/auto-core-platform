import { useQuery } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'
import { invoiceKeys } from './sales'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'

export type BillableOrders = components['schemas']['BillableOrdersResponseDto']
export type BillableOrder = components['schemas']['BillableOrderDto']
/** Handed over goods without an invoice: one row per customer, site and month (AUT-4530). */
export type UnbilledDeliveries = BillableOrders['unbilled_deliveries'][number]

export const billableOrdersKey = [...invoiceKeys.all, 'billable-orders'] as const

/** "Abzurechnen": completed sales and workshop orders without an invoice (AUT-1594). */
export function useBillableOrders() {
  return useQuery<BillableOrders>({
    queryKey: billableOrdersKey,
    queryFn: async () => {
      const response = await fetchWithAuth('/api/sales/invoices/billable-orders')
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.sales.fetchBillableOrdersFailed'))
      }
      return response.json() as Promise<BillableOrders>
    },
  })
}
