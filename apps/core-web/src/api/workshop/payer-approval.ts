import { useMutation, useQueryClient } from '@tanstack/react-query'

import { fetchWithAuth } from '../client'

import { workshopKeys } from './keys'
import { parseErrorResponse, WORKSHOP_API } from './request'

export type PayerApprovalInput = {
  orderId: string
  number: string
  limitAmount: string
  date: string
  name: string
  file: File | null
}

export function useRecordPayerApproval() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop', 'order', 'payer-approval'],
    mutationFn: async ({ orderId, number, limitAmount, date, name, file }: PayerApprovalInput) => {
      const body = new FormData()
      body.set('number', number)
      body.set('limit_amount', limitAmount)
      body.set('date', date)
      body.set('name', name)
      if (file) body.set('file', file)
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/payer-approval`, {
        method: 'POST',
        body,
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to save the approval')
      }
    },
    onSuccess: (_result, { orderId }) => queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) }),
  })
}

export async function fetchPayerApprovalPdf(orderId: string): Promise<Blob> {
  const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/payer-approval/document`)
  if (!response.ok) {
    throw await parseErrorResponse(response, 'Failed to load the approval')
  }
  return response.blob()
}
