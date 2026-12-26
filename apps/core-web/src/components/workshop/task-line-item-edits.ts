import { lineNetBeforeGlobalDiscount, roundMoney } from '@/lib/money';
import type { WorkshopLineItemType } from "@/api/types";
import type { LaborStandardTimeSource } from "./labor-resolution";

interface EditableLineItem {
  id: string;
  type: WorkshopLineItemType;
  itemNo: string;
  qty: number;
  unitPrice: number;
  lineDiscountPercent?: number;
  partExecutionStatus?: string | null;
  standardTimeSource?: string | null;
  standardFeeId?: string | null;
  isFixedPrice?: boolean;
}

/**
 * Adds a line, or adds its quantity to the line with the same type and item number. With `samePriceOnly` a price
 * typed for the new line is not dropped: another price makes another line (AUT-4066).
 */
export function mergeLineItem<T extends EditableLineItem>(
  lineItems: T[],
  next: T,
  { samePriceOnly = false }: { samePriceOnly?: boolean } = {},
): { items: T[]; mergedId: string | null } {
  // A chosen time stays on its own line: its source and audit belong to it.
  const existing = lineItems.find(
    (item) =>
      next.standardTimeSource !== "CHOSEN" &&
      item.standardTimeSource !== "CHOSEN" &&
      item.partExecutionStatus !== 'CANCELLED' &&
      (!samePriceOnly || item.unitPrice === next.unitPrice) &&
      item.type === next.type &&
      !!item.isFixedPrice === !!next.isFixedPrice &&
      // All standard fees share one item number, so each only adds up with itself.
      (item.standardFeeId ?? null) === (next.standardFeeId ?? null) &&
      item.itemNo.toLowerCase() === next.itemNo.toLowerCase(),
  );
  if (!existing) return { items: [...lineItems, next], mergedId: null };
  return {
    items: patchLineItem(lineItems, existing.id, {
      qty: existing.qty + next.qty,
    } as Partial<T>),
    mergedId: existing.id,
  };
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
export function taskLineNet(line: { qty: number; unitPrice: number; lineDiscountPercent?: number | null }): number {
  return lineNetBeforeGlobalDiscount({
    id: '',
    quantity: line.qty,
    unitPrice: line.unitPrice,
    taxRate: 0,
    discountType: 'PERCENTAGE',
    discountValue: line.lineDiscountPercent,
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
