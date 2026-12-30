import { lineNetBeforeGlobalDiscount, roundMoney } from '@/lib/money';
import type { CostBearer, WorkshopLineItemType } from "@/api/types";
import type { LaborStandardTimeSource } from "./labor-resolution";

interface EditableLineItem {
  id: string;
  type: WorkshopLineItemType;
  itemNo: string;
  qty: number;
  unitPrice: number;
  lineDiscountPercent?: number;
  lineDiscountAmount?: number;
  partExecutionStatus?: string | null;
  standardTimeSource?: string | null;
  standardFeeId?: string | null;
  isFixedPrice?: boolean;
  /** Null takes the cost bearer of the task. */
  costBearer?: CostBearer | null;
  customerSharePct?: number | null;
}

/** A fixed-price labor line never adds up with a line priced by time (AUT-4352). */
function isSameLineKind(a: EditableLineItem, b: EditableLineItem) {
  return a.type === b.type && !!a.isFixedPrice === !!b.isFixedPrice;
}

/**
 * Adds a line, or adds its quantity to the line with the same type and item number. Another price, discount or cost
 * bearer makes another line, so the price of the new part is not dropped (AUT-4074).
 */
export function mergeLineItem<T extends EditableLineItem>(
  lineItems: T[],
  next: T,
  taskCostBearer: CostBearer = "CUSTOMER",
): { items: T[]; mergedId: string | null; mergedQty?: number } {
  // A chosen time stays on its own line: its source and audit belong to it.
  const existing = lineItems.find(
    (item) =>
      next.standardTimeSource !== "CHOSEN" &&
      item.standardTimeSource !== "CHOSEN" &&
      item.partExecutionStatus !== 'CANCELLED' &&
      hasSameTerms(item, next, taskCostBearer) &&
      isSameLineKind(item, next) &&
      // All standard fees share one item number, so each only adds up with itself.
      (item.standardFeeId ?? null) === (next.standardFeeId ?? null) &&
      item.itemNo.toLowerCase() === next.itemNo.toLowerCase(),
  );
  if (!existing) return { items: [...lineItems, next], mergedId: null };
  const mergedQty = existing.qty + next.qty;
  return {
    items: patchLineItem(lineItems, existing.id, { qty: mergedQty } as Partial<T>),
    mergedId: existing.id,
    mergedQty,
  };
}

/** Same net price, discount and payer: only then can two lines be billed as one. */
function hasSameTerms(a: EditableLineItem, b: EditableLineItem, taskCostBearer: CostBearer): boolean {
  return (
    roundMoney(a.unitPrice) === roundMoney(b.unitPrice) &&
    (a.lineDiscountPercent ?? 0) === (b.lineDiscountPercent ?? 0) &&
    // A EUR discount belongs to one line: merging would double the quantity but not the discount.
    !a.lineDiscountAmount &&
    !b.lineDiscountAmount &&
    hasSamePayer(a, b, taskCostBearer)
  );
}

function hasSamePayer(a: EditableLineItem, b: EditableLineItem, taskCostBearer: CostBearer): boolean {
  return (
    (a.costBearer ?? taskCostBearer) === (b.costBearer ?? taskCostBearer) &&
    (a.customerSharePct ?? 0) === (b.customerSharePct ?? 0)
  );
}

export function patchLineItem<T extends { id: string }>(
  lineItems: T[],
  id: string,
  patch: Partial<T>,
): T[] {
  return lineItems.map((item) =>
    item.id === id ? applyPatch(item, patch) : item,
  );
}

/** Like the server: another net price ends the agreed gross price of the line (AUT-3986). */
function applyPatch<T extends object>(item: T, patch: Partial<T>): T {
  const next = { ...item, ...patch };
  const repriced = "unitPrice" in patch && "unitPrice" in item && patch.unitPrice !== item.unitPrice;
  return repriced ? { ...next, grossUnitPrice: null } : next;
}

/** Net of one task line after its own discount. */
export function taskLineNet(line: {
  qty: number
  unitPrice: number
  lineDiscountPercent?: number | null
  lineDiscountAmount?: number | null
}): number {
  return lineNetBeforeGlobalDiscount({
    id: '',
    quantity: line.qty,
    unitPrice: line.unitPrice,
    taxRate: 0,
    discountType: line.lineDiscountAmount ? 'FLAT_AMOUNT' : 'PERCENTAGE',
    discountValue: line.lineDiscountAmount || line.lineDiscountPercent,
  })
}

export function sumLineItems(
  lineItems: EditableLineItem[],
  type: WorkshopLineItemType,
): number {
  return roundMoney(
    lineItems
      .filter((item) => item.type === type)
      .reduce(
        (acc, item) =>
          acc + roundMoney(taskLineNet(item)),
        0,
      ),
  );
}

/** Labor lines keep the operation, the time and the cost rate they were added with. */
export function buildLaborMetadata(
  staged: {
    type: WorkshopLineItemType;
    laborOperationId?: string;
    standardAw?: number | null;
    standardTimeSource?: LaborStandardTimeSource;
    standardTimeFitmentId?: string;
    isFixedPrice?: boolean;
  },
  qty: number,
  internalCostRate: number | null,
) {
  if (staged.type !== "LABOR") return {};
  return {
    laborOperationId: staged.laborOperationId,
    // A fixed price without a time plans no hours.
    standardAw: staged.standardAw ?? (staged.isFixedPrice ? 0 : qty),
    ...(staged.isFixedPrice ? { isFixedPrice: true } : {}),
    standardTimeSource: staged.standardTimeSource,
    standardTimeFitmentId: staged.standardTimeFitmentId,
    actualHours: null,
    internalCostRate,
  };
}

/** Draft of a line typed into the search without catalogue or stock reference. */
export function buildFreeTextDraft(
  type: WorkshopLineItemType,
  text: string,
) {
  return {
    type,
    itemNo: text,
    description: text,
    unitPrice: 0,
    label: text,
    isFreeText: true,
  };
}
