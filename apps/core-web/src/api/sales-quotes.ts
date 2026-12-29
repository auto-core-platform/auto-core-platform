import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { throwIfSalesResponseNotOk } from './sales-api-errors'
import { salesOrderKeys } from './sales-orders'

export async function fetchSalesQuotePdf(id: string, language: 'de' | 'en'): Promise<Blob> {
  const response = await fetchWithAuth(`/api/sales-orders/${id}/quote/pdf?language=${language}`)
  await throwIfSalesResponseNotOk(response, i18n.t('sales:errors.generic'))
  return response.blob()
}

type QuoteStep =
  | { id: string; step: 'send'; body: { language: 'de' | 'en' } }
  | { id: string; step: 'convert'; body: { acceptExpired?: boolean } }
  | { id: string; step: 'reject'; body?: undefined }

const QUOTE_STEP_MUTATION_KEY = [...salesOrderKeys.all, 'quote-step'] as const

/** A step of a quote is running, wherever on the page it was started. */
export const useIsSalesQuoteStepRunning = () => useIsMutating({ mutationKey: QUOTE_STEP_MUTATION_KEY }) > 0

/** Send, convert or reject a quote; the order is reread afterwards, also after a refusal. */
export function useSalesQuoteStep() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: QUOTE_STEP_MUTATION_KEY,
    mutationFn: async ({ id, step, body }: QuoteStep) => {
      const response = await fetchWithAuth(`/api/sales-orders/${id}/quote/${step}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      })
      await throwIfSalesResponseNotOk(response, i18n.t('sales:errors.generic'))
      return response.json() as Promise<{ recipient?: string }>
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: salesOrderKeys.all }),
  })
}
