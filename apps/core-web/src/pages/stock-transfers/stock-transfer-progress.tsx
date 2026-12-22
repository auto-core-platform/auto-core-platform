import { useTranslation } from 'react-i18next'
import type { StockTransfer } from '@/api/stock-transfers'
import { StatusBadge } from '@/components/status/StatusBadge'

export type ReceiptProgress = 'PARTIAL' | 'DIFFERENCE'

type QtyLine = Pick<StockTransfer['lines'][number], 'shippedQty' | 'receivedQty' | 'returnedQty'>

/** Announced return that the source site has not accepted yet. */
export function returningQty(line: { returningQty?: string }): number {
  return Number(line.returningQty ?? 0)
}

/** Shipped minus received, returned and on the way back: what the destination can still receive or report. */
export function outstandingQty(line: QtyLine & { returningQty?: string }): number {
  const rest = Number(line.shippedQty) - Number(line.receivedQty) - Number(line.returnedQty) - returningQty(line)
  // Quantities have three decimals; rounding drops float remainders such as 0.8 - 0.7 - 0.1.
  return Math.round(rest * 1000) / 1000
}

/** True while the destination still has something to receive or report (AUT-3543). */
export function hasOutstanding(transfer: { lines: readonly (QtyLine & { returningQty?: string })[] }): boolean {
  return transfer.lines.some((line) => outstandingQty(line) > 0)
}

/**
 * Derived, no backend status: a shipped transfer with some goods booked in is partially received; a
 * completed one with returned goods closed with a difference.
 */
export function receiptProgress(transfer: Pick<StockTransfer, 'status' | 'lines'>): ReceiptProgress | null {
  if (transfer.status === 'SHIPPED') {
    const booked = transfer.lines.some((line) => Number(line.receivedQty) > 0 || Number(line.returnedQty) > 0)
    return booked ? 'PARTIAL' : null
  }
  if (transfer.status === 'COMPLETED') {
    return transfer.lines.some((line) => Number(line.returnedQty) > 0) ? 'DIFFERENCE' : null
  }
  return null
}

/** Status badge that names a partial receipt or a close with difference instead of plain "Versendet"/"Abgeschlossen". */
export function TransferStatusBadge({ transfer }: { transfer: Pick<StockTransfer, 'status' | 'lines'> }) {
  const { t } = useTranslation('inventory')
  const progress = receiptProgress(transfer)
  if (!progress) return <StatusBadge status={transfer.status} />
  return (
    <StatusBadge
      status={progress === 'PARTIAL' ? 'SHIPPED' : 'PARTIAL'}
      label={t(`stockTransfers.progress.${progress === 'PARTIAL' ? 'partial' : 'difference'}`)}
    />
  )
}
