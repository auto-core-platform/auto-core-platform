import { toast } from 'sonner'
import { i18n } from '@/lib/i18n'
import { transferNoticeFor, type TransferNoticeKind } from './open-steps'

/** Shows the in-app notice for a realtime transfer update that is meant for the active site (AUT-1682). */
export function showTransferNotice(
  action: 'CREATED' | 'UPDATED',
  transfer: Record<string, unknown>,
  activeSiteId: string | null,
): void {
  const notice = transferNoticeFor(action, transfer, activeSiteId)
  if (!notice) return
  const fromName = typeof transfer.fromSiteName === 'string' ? transfer.fromSiteName : ''
  const values = {
    number: notice.transferNumber,
    site: fromName,
    count: Array.isArray(transfer.lines) ? transfer.lines.length : 0,
    reason: notice.reason ?? '',
  }
  const messages: Record<TransferNoticeKind, string> = {
    requested: i18n.t('inventory:stockTransfers.notices.requested', values),
    approved: i18n.t('inventory:stockTransfers.notices.approved', values),
    rejected: i18n.t('inventory:stockTransfers.notices.rejected', values),
    shipped: i18n.t('inventory:stockTransfers.notices.shipped', values),
  }
  const message = messages[notice.kind]
  toast.info(message, { id: `stock-transfer-${notice.transferNumber}-${notice.kind}` })
}
