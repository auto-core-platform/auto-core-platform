import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { fetchWithAuth } from '@/api/client'
import { usePaymentDelivery } from '@/api/payment-delivery'
import type { components } from '@/api/generated/openapi'
import { receivablesKeys } from '@/api/receivables'
import { refreshReceivables } from '@/api/receivables-refresh'
import { invoiceKeys } from '@/api/sales'
import {
  fetchSettlement,
  invoiceSettlementKeys,
  throwIfSettlementResponseNotOk,
  type SettlementResponse,
} from '@/api/useInvoiceSettlement'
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
    queryKey: receivablesKeys.transferCandidates(customerId, digest),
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

const GATEWAY_STATUSES = [502, 503, 504]

async function postCustomerTransfer(customerId: string, payload: RecordCustomerTransfer): Promise<void> {
  const response = await fetchWithAuth(transferPath(customerId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const body = (await response.json().catch(() => ({}))) as SettlementResponse & { code?: string }
  // A gateway answered instead of the API: whether it booked is as unknown as after a dropped connection.
  if (GATEWAY_STATUSES.includes(response.status) && !body.code) throw new TypeError('No reply from the API')
  throwIfSettlementResponseNotOk(response, body, 'settlement.errors.recordFailed')
}

/**
 * AUT-4208: books one transfer on several invoices, over a bad network like the single transfer (AUT-3340).
 * The key stays until a booking succeeds, so sending the same request again books nothing twice.
 */
export function useRecordCustomerTransfer(customerId: string) {
  const keyRef = useRef(generateId())
  const queryClient = useQueryClient()
  const delivery = usePaymentDelivery()
  const refresh = (invoiceIds: string[]) => {
    void queryClient.invalidateQueries({ queryKey: invoiceKeys.all })
    for (const id of invoiceIds) void queryClient.invalidateQueries({ queryKey: invoiceSettlementKeys.detail(id) })
    refreshReceivables(queryClient)
  }
  const mutation = useMutation({
    networkMode: 'always',
    mutationKey: [...invoiceKeys.all, 'transfer', 'record-customer'],
    mutationFn: (input: CustomerTransferInput) => {
      const idempotencyKey = keyRef.current
      // All shares are booked or none, so the first invoice answers for the whole transfer.
      const { invoiceId } = input.allocations[0]
      return delivery.deliver({
        // The key the API stores on that invoice's payment.
        idempotencyKey: `${idempotencyKey}:${invoiceId}`,
        readState: () => fetchSettlement(invoiceId),
        send: async (): Promise<Pick<SettlementResponse, 'payment'>> => {
          await postCustomerTransfer(customerId, { idempotencyKey, ...input })
          return { payment: null }
        },
      })
    },
    onError: (_error, input) => refresh(input.allocations.map((allocation) => allocation.invoiceId)),
    onSuccess: (_data, input) => {
      keyRef.current = generateId()
      refresh(input.allocations.map((allocation) => allocation.invoiceId))
    },
  })
  return { ...mutation, phase: delivery.phase, cancelQueued: delivery.cancel }
}
