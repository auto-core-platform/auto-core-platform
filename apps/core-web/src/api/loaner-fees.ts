import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import type { components } from './generated/openapi'
import { loanerKeys } from './loaner-vehicles'

const LOANER_FEES_API = '/api/workshop/loaner-fees'
const openFeesKey = [...loanerKeys.all, 'open-fees'] as const

export type OpenLoanerFee = components['schemas']['OpenLoanerFeeDto']

/** "Noch zu verrechnen": returned loans whose cost is on no order and no invoice. */
export function useOpenLoanerFees({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery<components['schemas']['OpenLoanerFeeListDto']>({
    queryKey: openFeesKey,
    enabled,
    queryFn: () => fetchJsonWithAuth(LOANER_FEES_API, 'Failed to fetch open loaner fees'),
  })
}

export function useCreateLoanerFeeInvoice() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['loaner', 'fee-invoice'],
    mutationFn: (bookingId: string) =>
      fetchJsonWithAuth<components['schemas']['LoanerFeeInvoiceDto']>(
        `${LOANER_FEES_API}/${bookingId}/invoice`,
        'Failed to create loaner fee invoice',
        { method: 'POST' },
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: openFeesKey }),
  })
}

export function useWaiveLoanerFee() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['loaner', 'fee-waive'],
    mutationFn: ({ bookingId, reason }: { bookingId: string; reason: string }) =>
      fetchJsonWithAuth<components['schemas']['LoanerFeeWaivedDto']>(
        `${LOANER_FEES_API}/${bookingId}/waive`,
        'Failed to waive loaner fee',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason }),
        },
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: openFeesKey }),
  })
}
