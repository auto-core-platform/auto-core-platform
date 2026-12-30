import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { fetchWithAuth } from '@/api/client'
import type { components } from '@/api/generated/openapi'
import { receivablesKeys } from '@/api/receivables'
import { refreshReceivables } from '@/api/receivables-refresh'
import { invoiceKeys } from '@/api/sales'
import { invoiceSettlementKeys, throwIfSettlementResponseNotOk, type SettlementResponse } from '@/api/useInvoiceSettlement'
import { useScopeContextDigest, useScopeContextReady } from '@/auth/use-scope-context-digest'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { generateId } from '@/lib/id'

export type CustomerTransferCandidate = components['schemas']['CustomerTransferCandidateDto']
type RecordCustomerTransfer = components['schemas']['RecordCustomerTransferDto']
export type CustomerTransferInput = Omit<RecordCustomerTransfer, 'idempotencyKey'>

const transferPath = (customerId: string) => `/api/customers/${customerId}/transfer-payments`

/** Open invoices of the customer at the active site, oldest due first. */
export function useCustomerTransferCandidates(customerId: string) {
  const digest = useScopeContextDigest()
  const ready = useScopeContextReady()
  return useQuery<CustomerTransferCandidate[]>({
    queryKey: [...receivablesKeys.all, 'transfer-candidates', customerId, digest ?? 'default'],
    enabled: ready,
    refetchOnMount: 'always',
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth(`${transferPath(customerId)}/candidates`, { signal })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('finance:receivables.customerPayment.loadFailed'))
      }
      const body = (await response.json()) as components['schemas']['CustomerTransferCandidatesDto']
      return body.items
    },
  })
}

/**
 * AUT-4208: books one transfer on several invoices. The key stays until a booking succeeds, so sending
 * again after a lost reply is answered with the first result and books nothing twice.
 */
export function useRecordCustomerTransfer(customerId: string) {
  const keyRef = useRef(generateId())
  const queryClient = useQueryClient()
  const refresh = (invoiceIds: string[]) => {
    void queryClient.invalidateQueries({ queryKey: invoiceKeys.all })
    for (const id of invoiceIds) void queryClient.invalidateQueries({ queryKey: invoiceSettlementKeys.detail(id) })
    refreshReceivables(queryClient)
  }
  return useMutation({
    networkMode: 'always',
    mutationKey: [...invoiceKeys.all, 'transfer', 'record-customer'],
    mutationFn: async (input: CustomerTransferInput) => {
      const response = await fetchWithAuth(transferPath(customerId), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idempotencyKey: keyRef.current, ...input }),
      })
      const body = (await response.json().catch(() => ({}))) as SettlementResponse
      throwIfSettlementResponseNotOk(response, body, 'settlement.errors.recordFailed')
    },
    onError: (_error, input) => refresh(input.allocations.map((allocation) => allocation.invoiceId)),
    onSuccess: (_data, input) => {
      keyRef.current = generateId()
      refresh(input.allocations.map((allocation) => allocation.invoiceId))
    },
  })
}
