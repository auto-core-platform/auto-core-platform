import { useCallback, useState } from 'react'

import type { BankTransactionItem } from '@/api/useBankReconciliation'

/** Only an open supplier debit in Euro can be spread over several bills. */
function canCollect(tx: BankTransactionItem | null, canManage: boolean) {
  return (
    canManage &&
    tx !== null &&
    !tx.is_credit &&
    !tx.is_return_debit &&
    tx.currency === 'EUR' &&
    tx.status === 'UNMATCHED'
  )
}

export function useBankCollectiveDialog(tx: BankTransactionItem | null, canManage: boolean) {
  const [openFor, setOpenFor] = useState<string | null>(null)
  const allowed = canCollect(tx, canManage)
  const request = useCallback(() => setOpenFor(tx?.id ?? null), [tx?.id])
  const setOpen = useCallback((open: boolean) => setOpenFor((id) => (open ? id : null)), [])
  return {
    request: allowed ? request : undefined,
    open: allowed && openFor === tx?.id,
    setOpen,
  }
}
