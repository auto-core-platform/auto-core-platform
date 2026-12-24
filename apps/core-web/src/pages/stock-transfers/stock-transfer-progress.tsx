import { useTranslation } from 'react-i18next'
import type { StockTransfer } from '@/api/stock-transfers'
import { StatusBadge } from '@/components/status/StatusBadge'

export type ReceiptProgress = 'CLARIFICATION' | 'PARTIAL' | 'DIFFERENCE'

type TransferLine = StockTransfer['lines'][number]
type QtyLine = Pick<TransferLine, 'shippedQty' | 'receivedQty' | 'returnedQty'> &
  Partial<Pick<TransferLine, 'missingQty' | 'lostQty'>>

/** Reported as not arrived and not resolved yet (AUT-3542). */
export function missingQty(line: Partial<Pick<TransferLine, 'missingQty'>>): number {
  return Number(line.missingQty ?? 0)
}

export function lostQty(line: Partial<Pick<TransferLine, 'lostQty'>>): number {
  return Number(line.lostQty ?? 0)
}

/** Announced return that the source site has not accepted yet. */
export function returningQty(line: { returningQty?: string }): number {
  return Number(line.returningQty ?? 0)
}

/** Shipped minus everything booked, on the way back, under clarification or written off: what is still on the way. */
export function outstandingQty(line: QtyLine & { returningQty?: string }): number {
  const rest =
    Number(line.shippedQty) -
    Number(line.receivedQty) -
    Number(line.returnedQty) -
    returningQty(line) -
    missingQty(line) -
    lostQty(line)
  // Quantities have three decimals; rounding drops float remainders such as 0.8 - 0.7 - 0.1.
  return Math.round(rest * 1000) / 1000
}

/** True while the destination still has something to receive or report (AUT-3543). */
export function hasOutstanding(transfer: { lines: readonly (QtyLine & { returningQty?: string })[] }): boolean {
  return transfer.lines.some((line) => outstandingQty(line) > 0)
}

function isBooked(line: QtyLine) {
  return Number(line.receivedQty) > 0 || Number(line.returnedQty) > 0 || lostQty(line) > 0
}

/**
 * Derived, no backend status: a shipped transfer with an open "not arrived" report needs a clarification, one with
 * some goods booked in is partially received; a completed one with returned or lost goods closed with a difference.
 */
export function receiptProgress(transfer: Pick<StockTransfer, 'status' | 'lines'>): ReceiptProgress | null {
  if (transfer.status === 'SHIPPED') {
    if (transfer.lines.some((line) => missingQty(line) > 0)) return 'CLARIFICATION'
    return transfer.lines.some(isBooked) ? 'PARTIAL' : null
  }
  if (transfer.status === 'COMPLETED') {
    return transfer.lines.some((line) => Number(line.returnedQty) > 0 || lostQty(line) > 0) ? 'DIFFERENCE' : null
  }
  return null
}

export const RECEIPT_PROGRESS_LABEL_KEYS = {
  CLARIFICATION: 'stockTransfers.progress.clarification',
  PARTIAL: 'stockTransfers.progress.partial',
  DIFFERENCE: 'stockTransfers.progress.difference',
} as const

/** Status badge that names a partial receipt or a close with difference instead of plain "Versendet"/"Abgeschlossen". */
export function TransferStatusBadge({ transfer }: { transfer: Pick<StockTransfer, 'status' | 'lines'> }) {
  const { t } = useTranslation('inventory')
  const progress = receiptProgress(transfer)
  if (!progress) return <StatusBadge status={transfer.status} />
  return (
    <StatusBadge
      status={progress === 'PARTIAL' ? 'SHIPPED' : 'PARTIAL'}
      label={t(RECEIPT_PROGRESS_LABEL_KEYS[progress])}
    />
  )
}
