import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  useFileBankLegacyItem,
  type BankLegacyOpenItem,
  type BankSuggestionsResponse,
  type BankTransactionActionResult,
  type BankTransactionItem,
} from '@/api/useBankReconciliation'
import { getErrorMessage } from '@/lib/error-utils'

const NO_ITEMS: readonly BankLegacyOpenItem[] = []

export function legacyOpenItemsOf(data: BankSuggestionsResponse | undefined) {
  return data?.legacyOpenItems ?? NO_ITEMS
}

/** One click: file the credit under the open item and offer the usual undo (AUT-2978). */
export function useBankLegacyFiling({
  selectedTx,
  onFiled,
}: {
  selectedTx: BankTransactionItem | null
  onFiled: (tx: BankTransactionItem, result: BankTransactionActionResult, message: string) => void
}) {
  const { t } = useTranslation('finance')
  const mutation = useFileBankLegacyItem()
  const { mutateAsync, isPending } = mutation

  const fileLegacy = useCallback(
    async (item: BankLegacyOpenItem) => {
      if (!selectedTx || isPending) return
      try {
        const result = await mutateAsync({
          transactionId: selectedTx.id,
          expectedVersion: selectedTx.version,
          legacyDocumentId: item.id,
        })
        onFiled(selectedTx, result, t('bankReconciliation.legacy.filed', { number: item.docNo }))
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('bankReconciliation.legacy.fileFailed')))
      }
    },
    [isPending, mutateAsync, onFiled, selectedTx, t],
  )

  return { fileLegacy, isFilingLegacy: isPending }
}
