import { useTranslation } from 'react-i18next'
import { useFoundStockTransfer, useWriteOffStockTransfer } from '@/api/stock-transfers'
import type { StockTransfer } from '@/api/stock-transfers'
import { generateId } from '@/lib/id'
import type { ClarificationLine, ClarificationOutcome } from './stock-transfer-clarification'
import { runAction, type TransferLineError } from './use-stock-transfer-detail'

/** Sends a resolution of the "not arrived" clarification with the same toasts as the other transfer steps. */
export function useClarificationResolve(
  transfer: StockTransfer,
  setLineError: (error: TransferLineError | null) => void,
) {
  const { t } = useTranslation(['inventory'])
  const found = useFoundStockTransfer(transfer.id)
  const writeOff = useWriteOffStockTransfer(transfer.id)
  const pending = found.isPending || writeOff.isPending

  return {
    pending,
    resolve: (outcome: ClarificationOutcome, lines: ClarificationLine[], note: string) => {
      if (pending) return
      const payload = { expectedVersion: transfer.version, idempotencyKey: generateId(), lines }
      const lost = outcome === 'writeOff'
      return runAction(
        lost
          ? t('inventory:stockTransfers.detail.toast.writtenOff')
          : t('inventory:stockTransfers.detail.toast.found'),
        t('inventory:stockTransfers.detail.toast.actionFailed'),
        () => (lost ? writeOff.mutateAsync({ ...payload, note }) : found.mutateAsync(payload)),
        setLineError,
      )
    },
  }
}
