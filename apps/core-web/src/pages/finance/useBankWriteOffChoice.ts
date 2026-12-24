import { useCallback, useState } from 'react'
import { writeOffOffer, type WriteOffReason } from '@/components/finance/bank-write-off'
import type { ConfirmTarget } from './useBankManualMatch'

/**
 * "Rest offen lassen" is preselected. A choice belongs to one transfer, invoice and rest: any change of
 * these falls back to the preselection.
 */
export function useBankWriteOffChoice(
  transactionId: string | null,
  target: ConfirmTarget | null,
  source: Parameters<typeof writeOffOffer>[1],
) {
  const offer = writeOffOffer(target, source)
  const key = offer ? `${transactionId}:${offer.invoiceId}:${offer.rest}` : null
  const [choice, setChoice] = useState<{ key: string; reason: WriteOffReason } | null>(null)
  const reason = choice && choice.key === key ? choice.reason : null
  const select = useCallback(
    (next: WriteOffReason | null) => setChoice(next && key ? { key, reason: next } : null),
    [key],
  )
  const confirmTarget: ConfirmTarget | null =
    target && offer && reason ? { ...target, writeOff: { invoiceId: offer.invoiceId, reason } } : target
  return { offer, reason, select, confirmTarget }
}

export type BankWriteOffChoice = ReturnType<typeof useBankWriteOffChoice>
