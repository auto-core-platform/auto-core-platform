import { toast } from 'sonner'
import { formatQuantityLocalized } from '@/lib/format/display'
import { i18n } from '@/lib/i18n'
import { transferNoticeFor, type TransferNoticeKind } from './transfer-notice-kind'

/** Window event that carries a live transfer update to the notice listener. */
export const STOCK_TRANSFER_NOTICE_EVENT = 'acp:stock-transfer-updated'

/** "2× SKU-1 Name, 1× SKU-2 Name" from the lines a difference reports. */
function reportedItems(transfer: Record<string, unknown>): string {
  const notice = transfer.notice as
    { lines?: Array<{ sku: string | null; name: string | null; quantity: string }> } | undefined
  return (notice?.lines ?? [])
    .map((line) => `${formatQuantityLocalized(line.quantity, i18n.language)}× ${[line.sku, line.name].filter(Boolean).join(' ')}`)
    .join(', ')
}

/** Shows the in-app notice for a realtime transfer update that is meant for the active site (AUT-1682). */
export function showTransferNotice(
  action: 'CREATED' | 'UPDATED',
  transfer: Record<string, unknown>,
  activeSiteId: string | null,
): void {
  const notice = transferNoticeFor(action, transfer, activeSiteId)
  if (!notice) return
  // A new request comes from the destination site, which asks the source site for stock.
  const requesterName = typeof transfer.toSiteName === 'string' ? transfer.toSiteName : ''
  const values = {
    number: notice.transferNumber,
    site: requesterName,
    count: Array.isArray(transfer.lines) ? transfer.lines.length : 0,
    reason: notice.reason ?? '',
    order: typeof transfer.workshopOrderNumber === 'string' ? transfer.workshopOrderNumber : '',
  }
  const messages: Record<TransferNoticeKind, string> = {
    requested: i18n.t('inventory:stockTransfers.notices.requested', values),
    approved: i18n.t('inventory:stockTransfers.notices.approved', values),
    rejected: notice.reason
      ? i18n.t('inventory:stockTransfers.notices.rejected', values)
      : i18n.t('inventory:stockTransfers.notices.rejectedNoReason', values),
    shipped: i18n.t('inventory:stockTransfers.notices.shipped', values),
    cancelled: i18n.t('inventory:stockTransfers.notices.cancelled', values),
    discrepancy: i18n.t('inventory:stockTransfers.notices.discrepancy', {
      ...values,
      reason: i18n.t(`inventory:stockTransfers.detail.returnReasons.${notice.reason as 'TRANSPORT_DAMAGE' | 'NOT_ARRIVED' | 'WRONG_DELIVERY'}`),
      items: reportedItems(transfer),
    }),
    received: i18n.t('inventory:stockTransfers.notices.received', values),
  }
  const message = messages[notice.kind]
  toast.info(message, { id: `stock-transfer-${notice.transferNumber}-${notice.kind}` })
}
