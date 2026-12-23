import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { creditNoteKeys, useCreditNoteStockReturns } from '@/api/useCreditNotes'
import { formatQuantity } from '@/lib/format'

/** Receive dialog opened from a credit note (AUT-2949): number, open rest and why it cannot be booked. */
export function useReturnBooking({
  creditNoteId,
  itemId,
  open,
  quantity,
}: {
  creditNoteId: string | undefined
  itemId: string
  open: boolean
  quantity: number | null
}) {
  const { t } = useTranslation('inventory')
  const queryClient = useQueryClient()
  const { data, isError } = useCreditNoteStockReturns(open && creditNoteId ? creditNoteId : '')
  const line = data?.lines.find((entry) => entry.itemId === itemId)
  const remaining = Number(line?.remainingQuantity ?? 0)

  const blockedReason = (): string | null => {
    if (!creditNoteId) return null
    if (isError) return t('dialogs.receiveStock.returnUnavailable')
    if (!data) return t('dialogs.receiveStock.returnLoading')
    return remaining > 0 ? null : t('dialogs.receiveStock.returnDone')
  }
  const blocked = blockedReason()
  const exceeded =
    creditNoteId && !blocked && quantity !== null && quantity > remaining
      ? t('dialogs.receiveStock.returnExceeded', { remaining: formatQuantity(remaining) })
      : null

  return {
    creditNoteId,
    creditNumber: creditNoteId ? (data?.creditNumber ?? '') : undefined,
    blocked,
    exceeded,
    refresh: () => queryClient.invalidateQueries({ queryKey: creditNoteKeys.stockReturnsAll() }),
  }
}
