import { useMutation, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { dunningKeys } from './dunning'
import type { components } from './generated/openapi'
import { refreshReceivables } from './receivables-refresh'

export type ReceivableFlagInput = components['schemas']['SetReceivableFlagDto']

/** Sets (`input`) or removes (`null`) the mark of one open item; the lists and figures are read anew. */
export function useSaveReceivableFlag() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['receivables', 'flag'],
    mutationFn: async ({ invoiceId, input }: { invoiceId: string; input: ReceivableFlagInput | null }) => {
      const response = await fetchWithAuth(
        `/api/finance/receivables/${invoiceId}/flag`,
        input === null
          ? { method: 'DELETE' }
          : { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) },
      )
      if (!response.ok) await throwHttpError(response, i18n.t('finance:receivables.flag.saveFailed'))
    },
    onSettled: () => {
      refreshReceivables(queryClient)
      // The mark is also the invoice's dunning block.
      void queryClient.invalidateQueries({ queryKey: dunningKeys.all })
    },
  })
}
