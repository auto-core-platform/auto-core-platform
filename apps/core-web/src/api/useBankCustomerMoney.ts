import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { i18n } from '@/lib/i18n'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { purchaseInvoiceKeys } from './usePurchaseInvoices'
import { refreshReceivables } from './receivables-refresh'
import { bankReconciliationKeys } from './useBankReconciliation'

export type BankCustomerOrder = components['schemas']['BankCustomerOrderDto']
export type BankIgnoreRule = components['schemas']['BankIgnoreRuleDto']

const BANK_API = '/api/bank-reconciliation'

async function send(url: string, method: string, body?: unknown): Promise<Response> {
  const response = await fetchWithAuth(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) await throwHttpError(response, i18n.t('finance:bankReconciliation.money.failed'))
  return response
}

/** Everything that shows the transfer, the credit or the supplier credit changes together. */
export function refreshAfterMoney(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: bankReconciliationKeys.all })
  void queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.all })
  refreshReceivables(queryClient)
}

/** A bonus recorded from the supplier's document, one line per tax rate. */
export type BonusDocument = {
  vendorId: string
  creditNumber: string
  creditDate: string
  lines: { amount: number; taxRate: number }[]
  document: File
}

export type FileMoneyInput = { transactionId: string; expectedVersion: number } & (
  | { kind: 'credit'; customerId: string }
  | { kind: 'downPayment'; order: BankCustomerOrder }
  | { kind: 'bonus'; creditNoteIds: string[] }
  | ({ kind: 'bonusDocument'; creditNoteIds: string[] } & BonusDocument)
)

const ORDER_FIELD = {
  SALES_ORDER: 'salesOrderId',
  WORKSHOP_ORDER: 'workshopOrderId',
  VEHICLE_SALE: 'vehicleSaleId',
} as const

/** Multipart, so the notes and the transfer are booked by one request: all or nothing. */
async function sendBonusDocument(input: Extract<FileMoneyInput, { kind: 'bonusDocument' }>) {
  const form = new FormData()
  form.append('expectedVersion', String(input.expectedVersion))
  form.append('vendorId', input.vendorId)
  form.append('creditNumber', input.creditNumber)
  form.append('creditDate', input.creditDate)
  form.append('lines', JSON.stringify(input.lines))
  form.append('creditNoteIds', JSON.stringify(input.creditNoteIds))
  form.append('file', input.document)
  const response = await fetchWithAuth(`${BANK_API}/transactions/${input.transactionId}/supplier-bonus-document`, { method: 'POST', body: form })
  if (!response.ok) await throwHttpError(response, i18n.t('finance:bankReconciliation.money.failed'))
}

function moneyRequest(input: Exclude<FileMoneyInput, { kind: 'bonusDocument' }>): { action: string; body: Record<string, unknown> } {
  const version = { expectedVersion: input.expectedVersion }
  switch (input.kind) {
    case 'credit':
      return { action: 'customer-credit', body: { ...version, customerId: input.customerId } }
    case 'downPayment':
      return { action: 'down-payment', body: { ...version, [ORDER_FIELD[input.order.kind]]: input.order.id } }
    case 'bonus':
      return { action: 'supplier-bonus', body: { ...version, creditNoteIds: input.creditNoteIds } }
  }
}

export function useFileBankMoney() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['bank-reconciliation', 'money'],
    mutationFn: async (input: FileMoneyInput) => {
      if (input.kind === 'bonusDocument') return sendBonusDocument(input)
      const { action, body } = moneyRequest(input)
      await send(`${BANK_API}/transactions/${input.transactionId}/${action}`, 'POST', body)
    },
    onSettled: () => refreshAfterMoney(queryClient),
  })
}

export function useBankCustomerOrders(customerId: string | undefined) {
  return useQuery({
    queryKey: bankReconciliationKeys.customerOrders(customerId),
    enabled: Boolean(customerId),
    queryFn: async () => {
      const response = await send(`${BANK_API}/customers/${customerId}/orders`, 'GET')
      return ((await response.json()) as components['schemas']['BankCustomerOrdersDto']).items
    },
  })
}

export function useBankIgnoreRules(enabled: boolean) {
  return useQuery({
    queryKey: bankReconciliationKeys.ignoreRules(),
    enabled,
    queryFn: async () => {
      const response = await send(`${BANK_API}/ignore-rules`, 'GET')
      return ((await response.json()) as components['schemas']['BankIgnoreRulesDto']).items
    },
  })
}

export function useChangeBankIgnoreRule() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...bankReconciliationKeys.ignoreRules(), 'change'],
    mutationFn: async ({ id, reason }: { id: string; reason: string | null }) => {
      await send(`${BANK_API}/ignore-rules/${id}`, reason === null ? 'DELETE' : 'PATCH', reason === null ? undefined : { reason })
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: bankReconciliationKeys.ignoreRules() }),
  })
}
