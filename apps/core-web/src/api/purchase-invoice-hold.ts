import { useMutation, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { useRefreshStaffTasks } from './staff-tasks'
import { bankReconciliationKeys } from './useBankReconciliation'
import { purchaseInvoiceKeys } from './usePurchaseInvoices'

/** Active "do not pay" mark of a supplier bill (AUT-4911). */
export type PurchaseInvoiceHold = components['schemas']['PurchaseInvoiceHoldDto']
export type PurchaseInvoiceHoldReason = PurchaseInvoiceHold['reason']
export type PurchaseInvoiceHoldInput = components['schemas']['SetPurchaseInvoiceHoldDto']

/** The mark shows in the bill, the payables, "Meine Aufgaben" and the bank matching. */
function useRefreshHold() {
  const queryClient = useQueryClient()
  const refreshTasks = useRefreshStaffTasks()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.all }),
      queryClient.invalidateQueries({ queryKey: bankReconciliationKeys.all }),
      refreshTasks(),
    ])
}

async function sendHold(path: string, method: 'PUT' | 'POST', body: unknown): Promise<void> {
  const response = await fetchWithAuth(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) await throwHttpError(response, i18n.t('finance:purchaseBills.hold.failed'))
}

export function useSetPurchaseInvoiceHold(invoiceId: string) {
  const onSettled = useRefreshHold()
  return useMutation({
    mutationKey: [...purchaseInvoiceKeys.all, 'hold'],
    mutationFn: (input: PurchaseInvoiceHoldInput) => sendHold(`/api/purchase-invoices/${invoiceId}/hold`, 'PUT', input),
    onSettled,
  })
}

export function useReleasePurchaseInvoiceHold(invoiceId: string) {
  const onSettled = useRefreshHold()
  return useMutation({
    mutationKey: [...purchaseInvoiceKeys.all, 'release-hold'],
    mutationFn: (note: string | null) => sendHold(`/api/purchase-invoices/${invoiceId}/hold/release`, 'POST', { note }),
    onSettled,
  })
}
