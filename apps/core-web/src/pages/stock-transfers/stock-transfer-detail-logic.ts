import type { Access } from '@/access/access'
import { quantityIssue } from '@/components/inventory/quantity-field'
import type { StockTransfer } from '@/api/stock-transfers'
import { formatQuantityInput } from '@/lib/format'
import { normalizeGermanQuantity, parseGermanQuantity } from '@/lib/german-quantity'
import {
  canApproveOrRejectTransfer,
  canCancelTransfer,
  canReceiveTransfer,
  canResolveClarification,
  canReturnTransfer,
  canPrintDeliveryNote,
  canPrintPackingSlip,
  canShipTransfer,
  hasAcceptReturnMembership,
  hasReceiveMembership,
  hasShipMembership,
  resolveShipSourceLocationId,
} from './stock-transfer-permissions'
import type { SplitRow } from './ship-source-options'
import { outstandingQty } from './stock-transfer-progress'

export interface TransferViewer {
  activeSiteId: string | null
  access: Access
}

const NO_ACCESS = {
  canApprove: false,
  canCancel: false,
  canEdit: false,
  showApproveSourceBin: false,
  canShip: false,
  canReceive: false,
  canReturn: false,
  canResolveClarification: false,
  canPrintPackingSlip: false,
  canPrintDeliveryNote: false,
  showShipControls: false,
  showReceiveControls: false,
  needsFromSiteForShip: false,
  needsToSiteForReceive: false,
  canAcceptReturn: false,
  needsFromSiteForAccept: false,
}

export type TransferAccess = typeof NO_ACCESS

/** What the viewer may do with the transfer; all false while it is not loaded. */
export function getTransferAccess(
  transfer: StockTransfer | undefined,
  memberSiteIds: Set<string>,
  viewer: TransferViewer,
): TransferAccess {
  if (!transfer) return NO_ACCESS

  const { activeSiteId, access } = viewer
  const shipMember = hasShipMembership(transfer, memberSiteIds)
  const receiveMember = hasReceiveMembership(transfer, memberSiteIds)
  const canShip = canShipTransfer(transfer, memberSiteIds, activeSiteId)
  const canReceive = canReceiveTransfer(transfer, memberSiteIds, activeSiteId)
  // Bins come from the active site, so accepting a return needs the source site to be active.
  const acceptMember = hasAcceptReturnMembership(transfer, memberSiteIds)
  const atSource = activeSiteId === transfer.fromSiteId

  return {
    canApprove: canApproveOrRejectTransfer(transfer, memberSiteIds, access),
    canCancel: canCancelTransfer(transfer, memberSiteIds, access),
    // AUT-3553: only the requester edits, and only until the request is decided.
    canEdit: transfer.status === 'REQUESTED' && transfer.requestedByMe,
    // Bins come from the active site, so they are only valid for approval while that is the source site.
    showApproveSourceBin:
      canApproveOrRejectTransfer(transfer, memberSiteIds, access) && activeSiteId === transfer.fromSiteId,
    canShip,
    canReceive,
    canReturn: canReturnTransfer(transfer, memberSiteIds, access),
    canResolveClarification: canResolveClarification(transfer, memberSiteIds),
    canPrintPackingSlip: canPrintPackingSlip(transfer, memberSiteIds),
    canPrintDeliveryNote: canPrintDeliveryNote(transfer, memberSiteIds),
    showShipControls: shipMember && canShip,
    showReceiveControls: receiveMember && canReceive,
    needsFromSiteForShip: shipMember && activeSiteId !== transfer.fromSiteId,
    needsToSiteForReceive: receiveMember && activeSiteId !== transfer.toSiteId,
    canAcceptReturn: acceptMember && atSource,
    needsFromSiteForAccept: acceptMember && !atSource,
  }
}

export function buildShipLines(
  transfer: StockTransfer,
  sourceLocationByLine: Record<string, string>,
  splitByLine: Record<string, SplitRow[]> = {},
) {
  return transfer.lines
    .filter((line) => Number(line.approvedQty) > 0)
    .map((line) => {
      const split = splitByLine[line.id]
      return split?.length
        ? {
            id: line.id,
            sources: split.map((row) => ({
              locationId: row.locationId,
              quantity: parseGermanQuantity(row.quantity),
            })),
          }
        : {
            id: line.id,
            sourceLocationId: resolveShipSourceLocationId(line, sourceLocationByLine)!,
          }
    })
}

export function buildReceiveLines(
  transfer: StockTransfer,
  receiveQtyByLine: Record<string, string>,
  destLocationByLine: Record<string, string>,
) {
  return transfer.lines
    .map((line) => ({
      id: line.id,
      receiveQty: parseGermanQuantity(receiveQtyByLine[line.id] ?? '0'),
      destLocationId: line.destLocationId ?? destLocationByLine[line.id] ?? '',
    }))
    .filter((line) => line.receiveQty && line.destLocationId)
}

export type ReceiveLineIssues = Record<string, { qty: boolean; dest: boolean }>

/**
 * Fields to flag when a receive cannot be sent: a typed quantity without bin flags the bin; with nothing
 * receivable at all, every open position gets its missing quantity and bin flagged.
 */
export function findReceiveIssues(
  transfer: StockTransfer,
  receiveQtyByLine: Record<string, string>,
  destLocationByLine: Record<string, string>,
): ReceiveLineIssues {
  const issues: ReceiveLineIssues = {}
  const open = transfer.lines.filter((line) => outstandingQty(line) > 0)
  const nothingReceivable = buildReceiveLines(transfer, receiveQtyByLine, destLocationByLine).length === 0
  for (const line of open) {
    const hasQty = parseGermanQuantity(receiveQtyByLine[line.id] ?? '0') > 0
    const hasDest = Boolean(line.destLocationId ?? destLocationByLine[line.id])
    const flagQty = nothingReceivable && !hasQty
    const flagDest = !hasDest && (hasQty || nothingReceivable)
    if (flagQty || flagDest) issues[line.id] = { qty: flagQty, dest: flagDest }
  }
  return issues
}

export function buildReturnLines(
  transfer: StockTransfer,
  returnQtyByLine: Record<string, string>,
  wrongItemNotes: Record<string, string> = {},
) {
  return transfer.lines
    .map((line) => {
      const wrongItemNote = wrongItemNotes[line.id]?.trim()
      return {
        id: line.id,
        returnQty: parseGermanQuantity(returnQtyByLine[line.id] ?? '0'),
        ...(wrongItemNote ? { wrongItemNote } : {}),
      }
    })
    .filter((line) => line.returnQty)
}

/** Why a typed receive or return quantity cannot be booked; an empty field or 0 just skips the position. */
export function bookingQtyIssue(text: string, unit: string | null | undefined) {
  if (text.trim() === '') return null
  return quantityIssue(normalizeGermanQuantity(text), { unit, rule: 'nonNegative' })
}

/** True when an open position holds a typed quantity that must not be silently dropped or misread. */
export function hasInvalidBookingQty(transfer: StockTransfer, qtyByLine: Record<string, string>) {
  return transfer.lines.some(
    (line) => outstandingQty(line) > 0 && bookingQtyIssue(qtyByLine[line.id] ?? '', line.unit) !== null,
  )
}

/** True when a row of a bin split holds a quantity the part cannot be shipped in, e.g. half a piece. */
export function hasInvalidSplitQty(transfer: StockTransfer, splitByLine: Record<string, SplitRow[]>) {
  return transfer.lines.some((line) =>
    (splitByLine[line.id] ?? []).some((row) => bookingQtyIssue(row.quantity, line.unit) !== null),
  )
}

/** Pre-filled approve quantity: the full requested quantity, shown without trailing zeros. */
export function defaultApproveQty(line: StockTransfer['lines'][number]) {
  return formatQuantityInput(line.requestedQty)
}

/** Why a typed approve quantity is refused: 0 up to the requested quantity, whole for piece parts. */
export function approveQtyIssue(text: string, line: StockTransfer['lines'][number]) {
  const issue = quantityIssue(normalizeGermanQuantity(text), { unit: line.unit, rule: 'nonNegative' })
  if (issue) return issue
  return parseGermanQuantity(text) > Number(line.requestedQty) ? ('aboveRequested' as const) : null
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
    if (approveQtyIssue(raw, line)) return null
    const sourceLocationId = line.sourceLocationId ? undefined : sourceLocationByLine[line.id]
    lines.push({
      id: line.id,
      approvedQty: parseGermanQuantity(raw),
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
