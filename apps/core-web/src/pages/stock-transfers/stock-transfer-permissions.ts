import { can, type Access } from '@/access/access'
import type { StockTransfer } from '@/api/stock-transfers'
import { hasOutstanding, returningQty } from './stock-transfer-progress'
import { isSplitValid, splitAssigned, type SplitRow } from './ship-source-options'

/** Approving, rejecting and the from-site admin part of cancel/return: the permission OWNER and ADMIN hold. */
function holdsTransferAdminPermission(access: Access | null | undefined) {
  return can(access, 'stock.transfer.approve')
}

export function buildMemberSiteIdSet(siteIds: string[] | undefined) {
  return new Set(siteIds ?? [])
}

/**
 * The destination site a new transfer starts with: the active site, else the first site of the user, but only a
 * site that is in the directory (the options of the select). Otherwise '' so the select shows its placeholder.
 */
export function resolveDefaultToSiteId(
  directorySiteIds: string[],
  activeSiteId: string | null | undefined,
  mySiteIds: string[],
) {
  const candidates = [activeSiteId, mySiteIds[0]]
  return candidates.find((id): id is string => Boolean(id) && directorySiteIds.includes(id as string)) ?? ''
}

export function hasSiteMembership(siteId: string, memberSiteIds: Set<string>) {
  return memberSiteIds.has(siteId)
}

export function canSuggestSourceBin(fromSiteId: string, memberSiteIds: Set<string>) {
  return hasSiteMembership(fromSiteId, memberSiteIds)
}

export function canCancelTransfer(
  transfer: StockTransfer,
  memberSiteIds: Set<string>,
  access: Access | null | undefined,
) {
  if (transfer.status !== 'REQUESTED' && transfer.status !== 'APPROVED') return false
  if (transfer.requestedByMe) return true
  const isAdmin = holdsTransferAdminPermission(access)
  return isAdmin && hasSiteMembership(transfer.fromSiteId, memberSiteIds)
}

export function canApproveOrRejectTransfer(
  transfer: StockTransfer,
  memberSiteIds: Set<string>,
  access: Access | null | undefined,
) {
  if (transfer.status !== 'REQUESTED') return false
  const isAdmin = holdsTransferAdminPermission(access)
  return isAdmin && hasSiteMembership(transfer.fromSiteId, memberSiteIds)
}

export function canShipTransfer(
  transfer: StockTransfer,
  memberSiteIds: Set<string>,
  activeSiteId: string | null,
) {
  if (transfer.status !== 'APPROVED') return false
  if (!hasSiteMembership(transfer.fromSiteId, memberSiteIds)) return false
  return activeSiteId === transfer.fromSiteId
}

export function hasShipMembership(
  transfer: StockTransfer,
  memberSiteIds: Set<string>,
) {
  return transfer.status === 'APPROVED' && hasSiteMembership(transfer.fromSiteId, memberSiteIds)
}

/** Pick list: from the approval until it is received, for members of the source site (it names source bins). */
export function canPrintPackingSlip(transfer: StockTransfer, memberSiteIds: Set<string>) {
  return (
    (transfer.status === 'APPROVED' || transfer.status === 'SHIPPED') &&
    hasSiteMembership(transfer.fromSiteId, memberSiteIds)
  )
}

/** Delivery note: once shipped, for members of either site. */
export function canPrintDeliveryNote(transfer: StockTransfer, memberSiteIds: Set<string>) {
  return (
    (transfer.status === 'SHIPPED' || transfer.status === 'COMPLETED') &&
    (hasSiteMembership(transfer.fromSiteId, memberSiteIds) || hasSiteMembership(transfer.toSiteId, memberSiteIds))
  )
}

export function canReceiveTransfer(
  transfer: StockTransfer,
  memberSiteIds: Set<string>,
  activeSiteId: string | null,
) {
  if (transfer.status !== 'SHIPPED' || !hasOutstanding(transfer)) return false
  if (!hasSiteMembership(transfer.toSiteId, memberSiteIds)) return false
  return activeSiteId === transfer.toSiteId
}

export function hasReceiveMembership(
  transfer: StockTransfer,
  memberSiteIds: Set<string>,
) {
  return (
    transfer.status === 'SHIPPED' &&
    hasOutstanding(transfer) &&
    hasSiteMembership(transfer.toSiteId, memberSiteIds)
  )
}

export function resolveShipSourceLocationId(
  line: StockTransfer['lines'][number],
  sourceLocationByLine: Record<string, string>,
) {
  return sourceLocationByLine[line.id] ?? line.sourceLocationId ?? null
}

export function getLinesMissingShipSourceBins(
  transfer: StockTransfer,
  sourceLocationByLine: Record<string, string>,
  splitByLine: Record<string, SplitRow[]> = {},
) {
  return transfer.lines.filter((line) => {
    if (Number(line.approvedQty) <= 0) return false
    const split = splitByLine[line.id]
    if (split?.length) return !isSplitValid(split, line.approvedQty, line.sourceLocationId)
    return !resolveShipSourceLocationId(line, sourceLocationByLine)
  })
}

export function canSubmitShip(
  transfer: StockTransfer,
  sourceLocationByLine: Record<string, string>,
  splitByLine: Record<string, SplitRow[]> = {},
) {
  const shippableLines = transfer.lines.filter((line) => Number(line.approvedQty) > 0)
  if (shippableLines.length === 0) return false
  return getLinesMissingShipSourceBins(transfer, sourceLocationByLine, splitByLine).length === 0
}

/** The first split that does not work out, to say under the ship button why it is off. */
export function findSplitProblem(transfer: StockTransfer, splitByLine: Record<string, SplitRow[]>) {
  const line = transfer.lines.find((candidate) => {
    const split = splitByLine[candidate.id]
    return Boolean(split?.length) && !isSplitValid(split, candidate.approvedQty, candidate.sourceLocationId)
  })
  if (!line) return null
  return { assigned: splitAssigned(splitByLine[line.id]), requested: Number(line.approvedQty) }
}

export function canReturnTransfer(
  transfer: StockTransfer,
  memberSiteIds: Set<string>,
  access: Access | null | undefined,
) {
  if (transfer.status !== 'SHIPPED' || !hasOutstanding(transfer)) return false
  const isFromAdmin =
    holdsTransferAdminPermission(access) &&
    hasSiteMembership(transfer.fromSiteId, memberSiteIds)
  return hasSiteMembership(transfer.toSiteId, memberSiteIds) || isFromAdmin
}

/** AUT-3542: "not arrived" is resolved by members of the source site; the permission is checked by the action. */
export function canResolveClarification(transfer: StockTransfer, memberSiteIds: Set<string>) {
  return transfer.status === 'SHIPPED' && hasSiteMembership(transfer.fromSiteId, memberSiteIds)
}

/** A SHIPPED transfer with a return on its way to a source site the viewer belongs to (AUT-3543). */
export function hasAcceptReturnMembership(transfer: StockTransfer, memberSiteIds: Set<string>) {
  return (
    transfer.status === 'SHIPPED' &&
    hasSiteMembership(transfer.fromSiteId, memberSiteIds) &&
    transfer.lines.some((line) => returningQty(line) > 0)
  )
}

export function shouldShowSourceBinDetails(
  fromSiteId: string,
  memberSiteIds: Set<string>,
  sourceLocationId: string | null | undefined,
) {
  return Boolean(sourceLocationId) && hasSiteMembership(fromSiteId, memberSiteIds)
}
