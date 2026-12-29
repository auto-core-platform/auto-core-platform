import { resolvePartsPrices, type ResolvedPartsPrice } from '@/api/parts-pricing'
import type { components } from '@/api/generated/openapi'
import type { CatalogLaborSearchItem, CatalogPartSearchItem, CostBearer, WorkshopLineItemType } from '@/api/types'
import type { PriceNoteProps } from '@/components/parts/PriceNote'
import { partBrandDescription } from '@/lib/part-line-text'
import {
  stagedLaborPrice,
  stagedLaborTime,
  type LaborResolveContext,
  type LaborResolvedHint,
  type LaborStandardTimeSource,
  type LaborTimeCandidate,
  type StagedLaborTime,
} from './labor-resolution'
import { standardFeeLineFields } from './standard-fee-lines'
import { buildLaborMetadata } from './task-line-item-edits'
import type { TaskLineItem } from './TaskLineItemEditor'

/** A picked position before it is on the task. */
export interface TaskLineDraft {
  type: WorkshopLineItemType
  itemNo: string
  description: string
  unitPrice: number
  label: string
  isFreeText?: boolean
  catalogItemId?: string
  standardFeeId?: string
  taxRate?: number
  laborOperationId?: string
  standardAw?: number | null
  standardTimeSource?: LaborStandardTimeSource
  standardTimeFitmentId?: string
  isFixedPrice?: boolean
  timeCandidates?: LaborTimeCandidate[]
  timeReason?: StagedLaborTime['timeReason']
  hint?: LaborResolvedHint | null
  isResolving?: boolean
  priceSource?: components['schemas']['PriceSource']
  lineDiscountPercent?: number
  priceNote?: PriceNoteProps
}

export function laborDraft(operation: CatalogLaborSearchItem): TaskLineDraft {
  return {
    type: 'LABOR',
    itemNo: operation.code,
    description: operation.description,
    ...stagedLaborPrice(operation),
    label: `${operation.code} · ${operation.description}`,
    laborOperationId: operation.id,
    ...stagedLaborTime(operation),
  }
}

export function partDraft(part: CatalogPartSearchItem): TaskLineDraft {
  const description = partBrandDescription(part.brand, part.description)
  return {
    type: 'PART',
    itemNo: part.supplierPartNumber,
    description,
    unitPrice: part.retailPrice ?? 0,
    label: `${part.supplierPartNumber} · ${description}`,
    catalogItemId: part.catalogItemId ?? undefined,
    // A part from stock is priced by the server.
    ...(part.catalogItemId ? { priceSource: 'COMMON_PRICE' as const } : {}),
  }
}

function resolvedPriceFields(price: ResolvedPartsPrice): Partial<TaskLineDraft> {
  const discount = Number(price.discount_percent)
  return {
    unitPrice: Number(price.unit_price),
    priceSource: price.price_source,
    lineDiscountPercent: discount > 0 ? discount : undefined,
    priceNote: {
      groupCode: price.price_group_code,
      ruleName: price.rule_name,
      belowCost: price.below_cost,
      noPrice: price.no_price,
    },
  }
}

/** The draft with the server's price for this customer; it prices the line again on save. Without an answer the draft stays. */
export async function priceDraft(
  draft: TaskLineDraft,
  context: LaborResolveContext | undefined,
  costBearer: CostBearer | undefined,
): Promise<TaskLineDraft> {
  if (!draft.catalogItemId) return draft
  const [price] = await resolvePartsPrices({
    customer_id: context?.customerId ?? null,
    bill_to_customer_id: context?.billToCustomerId ?? null,
    vehicle_id: context?.vehicleId ?? null,
    // AUT-4074: the server prices the saved line for the task's payer; the merge compares the same price.
    cost_bearer: costBearer,
    part_ids: [draft.catalogItemId],
  }).catch(() => [])
  return price ? { ...draft, ...resolvedPriceFields(price) } : draft
}

export function draftToLine(
  id: string,
  draft: TaskLineDraft,
  { qty, unitPrice, internalCostRate = null }: { qty: number; unitPrice: number; internalCostRate?: number | null },
): TaskLineItem {
  return {
    id,
    type: draft.type,
    itemNo: draft.itemNo,
    description: draft.description,
    qty,
    unitPrice,
    catalogItemId: draft.catalogItemId ?? null,
    ...(draft.priceSource ? { priceSource: draft.priceSource } : {}),
    ...(draft.lineDiscountPercent ? { lineDiscountPercent: draft.lineDiscountPercent } : {}),
    ...standardFeeLineFields(draft),
    ...buildLaborMetadata(draft, qty, internalCostRate),
  }
}
