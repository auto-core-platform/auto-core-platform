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

export type FileMoneyInput = { transactionId: string; expectedVersion: number } & (
  | { kind: 'credit'; customerId: string }
  | { kind: 'downPayment'; order: BankCustomerOrder }
  | { kind: 'bonus'; creditNoteIds: string[] }
)

const ORDER_FIELD = {
  SALES_ORDER: 'salesOrderId',
  WORKSHOP_ORDER: 'workshopOrderId',
  VEHICLE_SALE: 'vehicleSaleId',
} as const

function moneyRequest(input: FileMoneyInput): { action: string; body: Record<string, unknown> } {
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
