import { useMutation, useQueryClient } from '@tanstack/react-query'
import { downloadPdfFromGetUrl, type PollPdfOptions } from '@/lib/async-pdf'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from '../client'
import { workshopKeys } from './keys'
import { WORKSHOP_API } from './request'

/**
 * AUT-4590: asks before recall work is billed to the customer. The caller passes it in, because this
 * module is part of the startup bundle and the dialog is not.
 */
type ConfirmingSend = (send: (confirmed: boolean) => Promise<Response>) => Promise<Response>

export const useCreateInvoiceFromWorkshopOrder = (confirming: ConfirmingSend) => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (orderId: string) => {
      const response = await confirming(async (confirmed) => {
        const attempt = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/create-invoice`, {
          method: 'POST',
          ...(confirmed
            ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ recallBillingConfirmed: true }) }
            : {}),
        })
        if (!attempt.ok) {
          await throwHttpError(attempt, i18n.t('common:apiErrors.workshop.createInvoiceFailed'))
        }
        return attempt
      })
      return response.json()
    },
    onSuccess: (_invoice, orderId) => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) })
    },
  })
}

export function useGenerateWorkshopPdf() {
  return useMutation({
    mutationFn: async (orderId: string) => {
      const response = await fetchWithAuth(
        `${WORKSHOP_API}/orders/${orderId}/pdf`,
        { method: 'POST' },
      )
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.workshop.generatePdfFailed'))
      }
      return response.json() as Promise<{
        message?: string
        enqueued?: boolean
        success?: boolean
        cached?: boolean
      }>
    },
  })
}

export async function downloadWorkshopPdf(
  orderId: string,
  options?: { poll?: boolean; pollOptions?: PollPdfOptions },
): Promise<Blob> {
  return downloadPdfFromGetUrl(`${WORKSHOP_API}/orders/${orderId}/pdf`, options)
}
