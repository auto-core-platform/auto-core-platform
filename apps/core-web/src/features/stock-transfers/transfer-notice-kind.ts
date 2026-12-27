export type TransferNoticeKind =
  'requested' | 'approved' | 'rejected' | 'shipped' | 'cancelled' | 'discrepancy' | 'received'

interface TransferNotice {
  kind: TransferNoticeKind
  transferNumber: string
  reason: string | null
}

/** What an update says it reports (AUT-3555), with the site it is for. */
const REPORTED: Record<string, { kind: TransferNoticeKind; site: 'fromSiteId' | 'toSiteId' }> = {
  CANCELLED: { kind: 'cancelled', site: 'fromSiteId' },
  DISCREPANCY: { kind: 'discrepancy', site: 'fromSiteId' },
  RECEIVED: { kind: 'received', site: 'toSiteId' },
}

function reportedNotice(
  transfer: Record<string, unknown>,
  transferNumber: string,
  activeSiteId: string,
): TransferNotice | null | undefined {
  const notice = transfer.notice as { kind?: string; reason?: string } | undefined
  const reported = REPORTED[notice?.kind ?? '']
  if (!reported) return undefined
  return transfer[reported.site] === activeSiteId
    ? { kind: reported.kind, transferNumber, reason: notice?.reason ?? null }
    : null
}

/**
 * The notice a realtime update means for the active site, or null. A new request, a cancellation after approval and a
 * difference tell the source site; approval, rejection, shipment and a receipt for an order tell the destination site.
 */
export function transferNoticeFor(
  action: 'CREATED' | 'UPDATED',
  transfer: Record<string, unknown>,
  activeSiteId: string | null,
): TransferNotice | null {
  if (!activeSiteId || typeof transfer.transferNumber !== 'string') return null
  const transferNumber = transfer.transferNumber
  if (action === 'CREATED') {
    return transfer.status === 'REQUESTED' && transfer.fromSiteId === activeSiteId
      ? { kind: 'requested', transferNumber, reason: null }
      : null
  }
  const reported = reportedNotice(transfer, transferNumber, activeSiteId)
  if (reported !== undefined) return reported
  if (transfer.toSiteId !== activeSiteId) return null
  const kinds: Record<string, TransferNoticeKind | undefined> = {
    APPROVED: 'approved',
    REJECTED: 'rejected',
    SHIPPED: 'shipped',
  }
  const kind = typeof transfer.status === 'string' ? kinds[transfer.status] : undefined
  if (!kind) return null
  const reason = kind === 'rejected' && typeof transfer.rejectReason === 'string' ? transfer.rejectReason : null
  return { kind, transferNumber, reason }
}
