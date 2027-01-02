import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/generated/openapi'
import { fetchWithAuth } from '@/api/client'
import { invoiceKeys } from '@/api/sales'
import { invoiceSettlementKeys, throwIfSettlementResponseNotOk, type SettlementResponse } from '@/api/useInvoiceSettlement'
import { postTransfer, useRefreshInvoice } from '@/api/useTransferPayments'
import { DUNNING_ROOT } from '@/features/realtime/realtime-query-roots'

export type BadDebtEntry = components['schemas']['BadDebtEntryDto']
export type BadDebtPreview = components['schemas']['BadDebtPreviewDto']
export type BadDebtReason = Exclude<BadDebtEntry['reason'], 'RECOVERY'>

export type RecordBadDebtInput = {
  requestId: string
  reason: BadDebtReason
  uncollectibleOn: string
  amount: string
  feeAmount?: string
  file: File
}

const basePath = (invoiceId: string) => `/api/invoices/${invoiceId}/bad-debts`

async function fetchPreview(invoiceId: string, amount: string | undefined): Promise<BadDebtPreview> {
  const query = amount ? `?amount=${encodeURIComponent(amount)}` : ''
  const response = await fetchWithAuth(`${basePath(invoiceId)}/preview${query}`, { credentials: 'include' })
  const body = (await response.json().catch(() => ({}))) as BadDebtPreview
  throwIfSettlementResponseNotOk(response, body, 'settlement.errors.recordFailed')
  return body
}

/**
 * The server's figures for one amount. Each amount is its own query without placeholder data and nothing is kept,
 * so a changed amount never shows the split of another one.
 */
export function useBadDebtPreview(invoiceId: string, amount?: string, enabled = true) {
  return useQuery({
    queryKey: invoiceSettlementKeys.badDebtPreview(invoiceId, amount),
    queryFn: () => fetchPreview(invoiceId, amount),
    enabled,
    staleTime: 0,
    gcTime: 0,
  })
}

/** After a write-off or its counter entry: invoice, settlement, open items and dunning. */
function useRefreshBadDebt(invoiceId: string) {
  const queryClient = useQueryClient()
  const refresh = useRefreshInvoice(invoiceId)
  return () => {
    refresh()
    void queryClient.invalidateQueries({ queryKey: DUNNING_ROOT })
  }
}

async function postBadDebt(invoiceId: string, { file, feeAmount, ...fields }: RecordBadDebtInput): Promise<SettlementResponse> {
  const form = new FormData()
  for (const [key, value] of Object.entries(fields)) form.append(key, value)
  if (feeAmount) form.append('feeAmount', feeAmount)
  form.append('file', file)
  const response = await fetchWithAuth(basePath(invoiceId), { method: 'POST', credentials: 'include', body: form })
  const body = (await response.json().catch(() => ({}))) as SettlementResponse
  throwIfSettlementResponseNotOk(response, body, 'settlement.errors.recordFailed')
  return body
}

export function useRecordBadDebt(invoiceId: string) {
  const refresh = useRefreshBadDebt(invoiceId)
  return useMutation({
    networkMode: 'always',
    mutationKey: [...invoiceKeys.all, 'bad-debt', 'record'],
    mutationFn: (input: RecordBadDebtInput) => postBadDebt(invoiceId, input),
    onSuccess: refresh,
    onError: refresh,
  })
}

export function useReverseBadDebt(invoiceId: string) {
  const refresh = useRefreshBadDebt(invoiceId)
  return useMutation({
    networkMode: 'always',
    mutationKey: [...invoiceKeys.all, 'bad-debt', 'reverse'],
    mutationFn: ({ writeOffId, reversalDate }: { writeOffId: string; reversalDate?: string }) =>
      postTransfer(`${basePath(invoiceId)}/${writeOffId}/reverse`, reversalDate ? { reversalDate } : {}),
    onSuccess: refresh,
    onError: refresh,
  })
}

export async function fetchBadDebtEvidence(invoiceId: string, writeOffId: string): Promise<Blob> {
  const response = await fetchWithAuth(`${basePath(invoiceId)}/${writeOffId}/evidence`, { credentials: 'include' })
  if (!response.ok) {
    throwIfSettlementResponseNotOk(response, await response.json().catch(() => ({})), 'settlement.errors.recordFailed')
  }
  return response.blob()
}
