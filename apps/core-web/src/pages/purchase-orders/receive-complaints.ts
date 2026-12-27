import type { components } from "@/api/generated/openapi";
import type { PurchaseOrderItem } from "@/api/types";
import { checkQuantity, parseQuantityInput } from "./quantity-input";
import type { ReceiveQuantities } from "./receive-quantities";

export type ComplaintReason = components["schemas"]["ReceiptComplaintDto"]["reason"];

/** The complaint reasons a delivery can raise on an ordered line. */
export const COMPLAINT_REASONS = ["DAMAGED", "WRONG_PART", "SURPLUS"] as const satisfies readonly ComplaintReason[];

export interface ComplaintDraft {
  text: string;
  reason: ComplaintReason;
  keepOpen: boolean;
}

export interface WrongPartDraft {
  key: number;
  partNumber: string;
  description: string;
  text: string;
}

export type ComplaintDrafts = Record<string, ComplaintDraft>;

export const emptyComplaint = (): ComplaintDraft => ({ text: "", reason: "DAMAGED", keepOpen: true });

/** The complained units of a line: 0 while empty, NaN for a text that is not a quantity. */
export function complaintQuantity(item: PurchaseOrderItem, draft: ComplaintDraft | undefined): number {
  const text = draft?.text.trim() ?? "";
  if (text === "" || parseQuantityInput(text) === 0) return 0;
  return checkQuantity(text, item.catalog_item?.unit).value ?? Number.NaN;
}

/** A complaint is part of the delivered quantity, so it can never be larger. */
export function complaintExceeds(complained: number, delivered: number): boolean {
  return complained > 0 && !(complained <= delivered);
}

/** What goes into free stock: delivered minus complained. */
export function goodQuantities(
  items: PurchaseOrderItem[],
  delivered: ReceiveQuantities,
  drafts: ComplaintDrafts,
): ReceiveQuantities {
  return Object.fromEntries(
    items.map((item) => {
      const total = delivered[item.id] ?? 0;
      const complained = complaintQuantity(item, drafts[item.id]);
      const good = complaintExceeds(complained, total) || Number.isNaN(complained)
        ? Number.NaN
        : Math.round((total - complained) * 1000) / 1000;
      return [item.id, good];
    }),
  );
}

export function complaintPayload(items: PurchaseOrderItem[], drafts: ComplaintDrafts) {
  return items.flatMap((item) => {
    const draft = drafts[item.id];
    const quantity = complaintQuantity(item, draft);
    if (!draft || !(quantity > 0)) return [];
    return [{
      itemId: item.id,
      quantity,
      reason: draft.reason,
      keepOpen: draft.reason !== "SURPLUS" && draft.keepOpen,
    }];
  });
}

/** A row needs a part number or a description and a quantity; an untouched row is ignored. */
export function wrongPartState(draft: WrongPartDraft): "empty" | "invalid" | "ok" {
  const named = draft.partNumber.trim() !== "" || draft.description.trim() !== "";
  const text = draft.text.trim();
  if (!named && text === "") return "empty";
  const quantity = parseQuantityInput(text);
  return named && quantity !== null && quantity > 0 ? "ok" : "invalid";
}

export function wrongPartPayload(drafts: WrongPartDraft[]) {
  return drafts
    .filter((draft) => wrongPartState(draft) === "ok")
    .map((draft) => ({
      ...(draft.partNumber.trim() ? { partNumber: draft.partNumber.trim() } : {}),
      description: draft.description.trim(),
      quantity: parseQuantityInput(draft.text) as number,
    }));
}
