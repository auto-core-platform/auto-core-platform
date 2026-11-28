import {
  mapOperationDtoToStatus,
  type GuardedPriceItemStatus,
  type InventoryPriceOperationDto,
} from '@/api/inventory-price-operations'

export type PriceOperationGroup = {
  itemId: string
  primary: InventoryPriceOperationDto
  history: InventoryPriceOperationDto[]
  finalKeys: string[]
}

const STATUS_PRIORITY: Record<GuardedPriceItemStatus, number> = {
  UNRESOLVED: 0,
  CONFLICT: 1,
  PENDING: 2,
  APPLIED: 3,
  FENCED: 3,
  OUTCOME_UNAVAILABLE: 3,
  FORBIDDEN: 3,
  NOT_FOUND: 3,
  INVALID: 3,
}

function pickPrimaryOperation(
  operations: InventoryPriceOperationDto[],
  statusOverrides: Record<string, GuardedPriceItemStatus>,
): InventoryPriceOperationDto {
  let best = operations[0]
  let bestRank = STATUS_PRIORITY[statusOverrides[best.key] ?? mapOperationDtoToStatus(best)]
  for (let i = 1; i < operations.length; i += 1) {
    const candidate = operations[i]
    const rank = STATUS_PRIORITY[statusOverrides[candidate.key] ?? mapOperationDtoToStatus(candidate)]
    if (rank < bestRank) {
      best = candidate
      bestRank = rank
    }
  }
  return best
}

export function groupPriceOperations(
  operations: InventoryPriceOperationDto[],
  statusOverrides: Record<string, GuardedPriceItemStatus>,
): PriceOperationGroup[] {
  const byItem = new Map<string, InventoryPriceOperationDto[]>()
  for (const op of operations) {
    const existing = byItem.get(op.itemId)
    if (existing) {
      existing.push(op)
    } else {
      byItem.set(op.itemId, [op])
    }
  }

  const groups: PriceOperationGroup[] = []
  for (const [itemId, itemOps] of byItem) {
    const primary = pickPrimaryOperation(itemOps, statusOverrides)
    const history = itemOps.filter((op) => op.key !== primary.key)
    const finalKeys = itemOps.filter((op) => op.state !== 'ACCEPTED').map((op) => op.key)
    groups.push({ itemId, primary, history, finalKeys })
  }
  return groups
}
