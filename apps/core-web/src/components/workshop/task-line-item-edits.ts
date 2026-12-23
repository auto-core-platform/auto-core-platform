import { lineGrossAmount, roundMoney } from '@/lib/money';
import type { WorkshopLineItemType } from "@/api/types";

interface EditableLineItem {
  id: string;
  type: WorkshopLineItemType;
  itemNo: string;
  qty: number;
  unitPrice: number;
  partExecutionStatus?: string | null;
}

/** Adds a line, or adds its quantity to the line with the same type and item number. */
export function mergeLineItem<T extends EditableLineItem>(
  lineItems: T[],
  next: T,
): { items: T[]; mergedId: string | null } {
  const existing = lineItems.find(
    (item) =>
      item.partExecutionStatus !== 'CANCELLED' &&
      item.type === next.type &&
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

export function sumLineItems(
  lineItems: EditableLineItem[],
  type: WorkshopLineItemType,
): number {
  return roundMoney(
    lineItems
      .filter((item) => item.type === type)
      .reduce(
        (acc, item) =>
          acc + roundMoney(lineGrossAmount({ quantity: item.qty, unitPrice: item.unitPrice })),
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
  },
  qty: number,
  internalCostRate: number | null,
) {
  if (staged.type !== "LABOR") return {};
  return {
    laborOperationId: staged.laborOperationId,
    standardAw: staged.standardAw ?? qty,
    actualHours: null,
    internalCostRate,
  };
}

/** Draft of a line typed into the search without catalogue or stock reference. */
export function buildFreeTextDraft(
  type: WorkshopLineItemType,
  text: string,
  laborRate: number | null | undefined,
) {
  return {
    type,
    itemNo: text,
    description: text,
    unitPrice: type === "LABOR" ? (laborRate ?? 0) : 0,
    label: text,
  };
}
