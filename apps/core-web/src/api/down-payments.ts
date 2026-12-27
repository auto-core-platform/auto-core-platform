import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { DOWN_PAYMENTS_ROOT } from '@/features/realtime/realtime-query-roots'
import { vehicleStockKeys } from './vehicle-stock'
import type { components } from './generated/openapi'

export type DownPayment = components['schemas']['DownPaymentDto']
export type CreateDownPayment = components['schemas']['CreateDownPaymentDto']
export type DownPaymentSource = Pick<CreateDownPayment, 'salesOrderId' | 'workshopOrderId' | 'vehicleSaleId'>

const DOWN_PAYMENTS_API = '/api/down-payments'
const downPaymentKey = (source: DownPaymentSource) => [...DOWN_PAYMENTS_ROOT, source] as const

export function useDownPayments(source: DownPaymentSource, enabled: boolean) {
  return useQuery<DownPayment[]>({
    queryKey: downPaymentKey(source),
    enabled,
    // Payments and cancellations happen on the invoice page.
    refetchOnMount: 'always',
    queryFn: async () => {
      const response = await fetchWithAuth(`${DOWN_PAYMENTS_API}?${new URLSearchParams(source as Record<string, string>)}`)
      if (!response.ok) throw await parseHttpError(response, i18n.t('sales:downPayments.loadFailed'))
      return ((await response.json()) as { items: DownPayment[] }).items
    },
  })
}

export function useCreateDownPayment(source: DownPaymentSource) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...downPaymentKey(source), 'create'],
    mutationFn: async (amount: Pick<CreateDownPayment, 'amount' | 'percent'>) => {
      const response = await fetchWithAuth(DOWN_PAYMENTS_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...source, ...amount }),
      })
      if (!response.ok) throw await parseHttpError(response, i18n.t('sales:downPayments.createFailed'))
      return (await response.json()) as DownPayment
    },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: downPaymentKey(source) }),
        // AUT-4689: taking the deposit over changes `reservation_deposit_held` of the sale.
        source.vehicleSaleId
          ? queryClient.invalidateQueries({ queryKey: vehicleStockKeys.sale(source.vehicleSaleId) })
          : undefined,
      ]),
  })
}
