import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  useBankReturnSuggestions,
  useConfirmBankReturn,
  type BankReturnSuggestion,
  type BankTransactionItem,
} from '@/api/useBankReconciliation'
import { getErrorMessage } from '@/lib/error-utils'

/** Open return debit of the selection, or null (AUT-2912). */
function openReturnDebit(tx: BankTransactionItem | null): BankTransactionItem | null {
  return tx?.is_return_debit && tx.status === 'UNMATCHED' ? tx : null
}

/** Suggestions and confirm for a returned direct debit: the original payment is taken back. */
export function useBankReturnDebit(selectedTx: BankTransactionItem | null, canManage: boolean) {
  const { t } = useTranslation('finance')
  const debit = openReturnDebit(selectedTx)
  const suggestionsQuery = useBankReturnSuggestions(debit?.id ?? null)
  const confirmMutation = useConfirmBankReturn()
  const suggestions: readonly BankReturnSuggestion[] = debit ? (suggestionsQuery.data?.data ?? []) : []
  const [pickedId, setPickedId] = useState<string | null>(null)

  useEffect(() => setPickedId(null), [debit?.id])

  const selected = suggestions.find((item) => item.transactionId === pickedId) ?? suggestions[0] ?? null
  const canConfirm = canManage && Boolean(debit && selected) && !confirmMutation.isPending

  const confirm = useCallback(async () => {
    if (!debit || !selected || !canManage || confirmMutation.isPending) return
    try {
      await confirmMutation.mutateAsync({
        transactionId: debit.id,
        expectedVersion: debit.version,
        originalTransactionId: selected.transactionId,
      })
      toast.success(t('bankReconciliation.returnDebit.confirmed'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('bankReconciliation.returnDebit.confirmFailed')))
    }
  }, [canManage, confirmMutation, debit, selected, t])

  const confirmSync = useCallback(() => void confirm(), [confirm])

  return {
    confirmSync,
    isReturnDebit: debit !== null,
    suggestions,
    isLoading: suggestionsQuery.isLoading,
    isError: suggestionsQuery.isError,
    retry: () => void suggestionsQuery.refetch(),
    selectedId: selected?.transactionId ?? null,
    select: setPickedId,
    canConfirm,
    isConfirming: confirmMutation.isPending,
    confirm,
  }
}

export type BankReturnDebitState = ReturnType<typeof useBankReturnDebit>
