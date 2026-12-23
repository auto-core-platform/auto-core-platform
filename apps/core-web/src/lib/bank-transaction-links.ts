import { can, type Access } from '@/access/access'
import { useAuthSession } from '@/api/auth-session'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** Whether links into the bank reconciliation lead somewhere for this user. */
export function useCanOpenBank(access: Access): boolean {
  const session = useAuthSession().data
  return session?.bankReconciliationEnabled === true && can(access, 'bank_reconciliation.read')
}

/** Deep link to one bank transaction, on the tab of its current status (AUT-2931). */
export function bankTransactionHref(transactionId: string, status: string | null | undefined): string {
  const params = new URLSearchParams()
  if (status && status !== 'UNMATCHED') params.set('status', status)
  params.set('tx', transactionId)
  return `${APP_ROUTE_PATHS.bankReconciliation}?${params.toString()}`
}

/** The open transactions that match what is still due on an invoice (AUT-2931). */
export function openBankAmountHref(outstanding: string | undefined, language: string): string {
  const amount = Number(outstanding)
  if (!(amount > 0)) return APP_ROUTE_PATHS.bankReconciliation
  const fixed = amount.toFixed(2)
  const q = language.startsWith('de') ? fixed.replace('.', ',') : fixed
  return `${APP_ROUTE_PATHS.bankReconciliation}?${new URLSearchParams({ q }).toString()}`
}
