import { useMutation, useQueryClient } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import { workshopKeys } from './workshop/keys'

/** AUT-3911: an order with nothing but internal work is closed without an invoice. */
export function useCloseInternalOrder() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...workshopKeys.all, 'close-internal'],
    mutationFn: async (orderId: string) => {
      const response = await fetchWithAuth(`/api/invoices/workshop-orders/${orderId}/close-internal`, { method: 'POST' })
      if (!response.ok) throw await parseHttpError(response, 'Failed to close the order')
    },
    onSuccess: (_data, orderId) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) }),
        queryClient.invalidateQueries({ queryKey: workshopKeys.orders() }),
        queryClient.invalidateQueries({ queryKey: workshopKeys.orderCursorLists() }),
      ]),
  })
}
