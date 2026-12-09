import type { Access } from '@/access/access'
import type { StockTransfer } from '@/api/stock-transfers'
import {
  canApproveOrRejectTransfer,
  canCancelTransfer,
  canReceiveTransfer,
  canReturnTransfer,
  canShipTransfer,
  hasReceiveMembership,
  hasShipMembership,
  resolveShipSourceLocationId,
} from './stock-transfer-permissions'

export interface TransferViewer {
  activeSiteId: string | null
  currentUserId: string | null
  access: Access
}

const NO_ACCESS = {
  canApprove: false,
  canCancel: false,
  showApproveSourceBin: false,
  canShip: false,
  canReceive: false,
  canReturn: false,
  showShipControls: false,
  showReceiveControls: false,
  needsFromSiteForShip: false,
  needsToSiteForReceive: false,
}

export type TransferAccess = typeof NO_ACCESS

/** What the viewer may do with the transfer; all false while it is not loaded. */
export function getTransferAccess(
  transfer: StockTransfer | undefined,
  memberSiteIds: Set<string>,
  viewer: TransferViewer,
): TransferAccess {
  if (!transfer) return NO_ACCESS

  const { activeSiteId, currentUserId, access } = viewer
  const shipMember = hasShipMembership(transfer, memberSiteIds)
  const receiveMember = hasReceiveMembership(transfer, memberSiteIds)
  const canShip = canShipTransfer(transfer, memberSiteIds, activeSiteId)
  const canReceive = canReceiveTransfer(transfer, memberSiteIds, activeSiteId)

  return {
    canApprove: canApproveOrRejectTransfer(transfer, memberSiteIds, access),
    canCancel: canCancelTransfer(transfer, memberSiteIds, currentUserId, access),
    // Bins come from the active site, so they are only valid for approval while that is the source site.
    showApproveSourceBin:
      canApproveOrRejectTransfer(transfer, memberSiteIds, access) && activeSiteId === transfer.fromSiteId,
    canShip,
    canReceive,
    canReturn: canReturnTransfer(transfer, memberSiteIds, access),
    showShipControls: shipMember && canShip,
    showReceiveControls: receiveMember && canReceive,
    needsFromSiteForShip: shipMember && activeSiteId !== transfer.fromSiteId,
    needsToSiteForReceive: receiveMember && activeSiteId !== transfer.toSiteId,
  }
}

export function buildShipLines(
  transfer: StockTransfer,
  sourceLocationByLine: Record<string, string>,
) {
  return transfer.lines
    .filter((line) => Number(line.approvedQty) > 0)
    .map((line) => ({
      id: line.id,
      sourceLocationId: resolveShipSourceLocationId(line, sourceLocationByLine)!,
    }))
}

export function buildReceiveLines(
  transfer: StockTransfer,
  receiveQtyByLine: Record<string, string>,
  destLocationByLine: Record<string, string>,
) {
  return transfer.lines
    .map((line) => ({
      id: line.id,
      receiveQty: Number(receiveQtyByLine[line.id] ?? '0'),
      destLocationId: destLocationByLine[line.id] ?? line.destLocationId ?? '',
    }))
    .filter((line) => line.receiveQty && line.destLocationId)
}

export function buildReturnLines(
  transfer: StockTransfer,
  returnQtyByLine: Record<string, string>,
) {
  return transfer.lines
    .map((line) => ({ id: line.id, returnQty: Number(returnQtyByLine[line.id] ?? '0') }))
    .filter((line) => line.returnQty)
}

/** Pre-filled approve quantity: the full requested quantity, shown without trailing zeros. */
export function defaultApproveQty(line: StockTransfer['lines'][number]) {
  return String(Number(line.requestedQty))
}

/** True when the typed quantity is a number between 0 and the requested quantity with at most 3 decimals. */
function isValidApproveQty(raw: string, requestedQty: number) {
  if (raw.trim() === '') return false
  const qty = Number(raw)
  return (
    Number.isFinite(qty) && qty >= 0 && qty <= requestedQty && Math.round(qty * 1000) / 1000 === qty
  )
}

/** Approve payload per line (quantity and optional source bin), or null when a typed quantity is invalid. */
export function buildApproveLines(
  transfer: StockTransfer,
  approveQtyByLine: Record<string, string>,
  sourceLocationByLine: Record<string, string>,
) {
  const lines = []
  for (const line of transfer.lines) {
    const raw = approveQtyByLine[line.id] ?? defaultApproveQty(line)
    if (!isValidApproveQty(raw, Number(line.requestedQty))) return null
    const sourceLocationId = line.sourceLocationId ? undefined : sourceLocationByLine[line.id]
    lines.push({
      id: line.id,
      approvedQty: Number(raw),
      ...(sourceLocationId ? { sourceLocationId } : {}),
    })
  }
  return lines
}

/** True once the approved quantity of any position is below what was requested. */
export function hasQtyDeviation(transfer: StockTransfer) {
  if (transfer.status === 'REQUESTED' || transfer.status === 'REJECTED' || transfer.status === 'CANCELLED') {
    return false
  }
  return transfer.lines.some((line) => Number(line.approvedQty) < Number(line.requestedQty))
}

export function lineHasQtyDeviation(transfer: StockTransfer, line: StockTransfer['lines'][number]) {
  return hasQtyDeviation(transfer) && Number(line.approvedQty) < Number(line.requestedQty)
}
