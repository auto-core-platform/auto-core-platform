export type TransferNoticeKind = 'requested' | 'approved' | 'rejected' | 'shipped'

/**
 * The notice a realtime update means for the active site, or null. A new request tells the source site;
 * approval, rejection and shipment tell the requesting (destination) site.
 */
export function transferNoticeFor(
  action: 'CREATED' | 'UPDATED',
  transfer: Record<string, unknown>,
  activeSiteId: string | null,
): { kind: TransferNoticeKind; transferNumber: string; reason: string | null } | null {
  if (!activeSiteId || typeof transfer.transferNumber !== 'string') return null
  const transferNumber = transfer.transferNumber
  if (action === 'CREATED') {
    return transfer.status === 'REQUESTED' && transfer.fromSiteId === activeSiteId
      ? { kind: 'requested', transferNumber, reason: null }
      : null
  }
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
