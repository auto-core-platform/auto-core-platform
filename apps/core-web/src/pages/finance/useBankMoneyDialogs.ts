import { useCallback, useState } from 'react'

import type { BankTransactionItem } from '@/api/useBankReconciliation'

type Kind = 'customerMoney' | 'supplierBonus'

/** Only open money that came in, in Euro and not yet allocated, can be filed without an invoice. */
function canFile(tx: BankTransactionItem | null, canManage: boolean) {
  return (
    canManage &&
    tx !== null &&
    tx.is_credit &&
    !tx.is_return_debit &&
    tx.currency === 'EUR' &&
    tx.status === 'UNMATCHED' &&
    !tx.allocations?.length
  )
}

/** AUT-2925: dialogs for money without an invoice and for the "always ignore" rules. */
export function useBankMoneyDialogs(tx: BankTransactionItem | null, canManage: boolean) {
  const [openFor, setOpenFor] = useState<{ id: string; kind: Kind } | null>(null)
  const [rulesOpen, setRulesOpen] = useState(false)
  const allowed = canFile(tx, canManage)
  const txId = tx?.id
  const requestCustomerMoney = useCallback(() => setOpenFor(txId ? { id: txId, kind: 'customerMoney' } : null), [txId])
  const requestSupplierBonus = useCallback(() => setOpenFor(txId ? { id: txId, kind: 'supplierBonus' } : null), [txId])
  const openRules = useCallback(() => setRulesOpen(true), [])
  const close = useCallback((open: boolean) => setOpenFor((current) => (open ? current : null)), [])
  const isOpen = (kind: Kind) => allowed && openFor?.id === txId && openFor?.kind === kind

  return {
    onCustomerMoney: allowed ? requestCustomerMoney : undefined,
    onSupplierBonus: allowed ? requestSupplierBonus : undefined,
    customerMoneyOpen: isOpen('customerMoney'),
    supplierBonusOpen: isOpen('supplierBonus'),
    setOpen: close,
    rulesOpen,
    setRulesOpen,
    openRules,
  }
}
