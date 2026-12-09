import type { StockTransfer } from '@/api/stock-transfers'

type TransferStep = Pick<StockTransfer, 'status' | 'fromSiteId' | 'toSiteId'>

/**
 * Transfers waiting for a move of the active site (AUT-1682): approve or reject and ship at the source site,
 * receive at the destination site.
 */
export function countOpenTransferSteps(
  transfers: readonly TransferStep[] | undefined,
  activeSiteId: string | null,
): number {
  if (!activeSiteId || !Array.isArray(transfers)) return 0
  return transfers.filter((transfer) => {
    if (transfer.status === 'REQUESTED' || transfer.status === 'APPROVED') {
      return transfer.fromSiteId === activeSiteId
    }
    return transfer.status === 'SHIPPED' && transfer.toSiteId === activeSiteId
  }).length
}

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
