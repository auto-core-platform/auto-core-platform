import type { ReplacementPartRequest, ReplacementPreview, ReplacementRequest, ReplacementSource } from "@/api/purchase-replacements";
import type { PurchaseOrderItem } from "@/api/types";
import { parseLocalizedAmount } from "@/lib/euro-input";
import { openRemainder } from "./ReceiveQuantityInput";
import { checkQuantity, parseQuantityInput } from "./quantity-input";

export type PartDraft = {
  key: number;
  number: string;
  /** New units per replaced unit of the ordered part. */
  perUnit: string;
  unitCost: string;
  name: string;
  listPrice: string;
  salesPrice: string;
};

export type ReplacementDraft = {
  /** The answer to "replacement or wrong delivery?"; a known successor needs none. */
  kind: "replacement" | "wrong" | null;
  units: string;
  parts: PartDraft[];
  /** Further old lines replaced by the same new part, item id to units. */
  others: Record<string, string>;
  source: ReplacementSource;
  remember: boolean;
};

export type ReplacementReason =
  | "numberRequired"
  | "checking"
  | "kindRequired"
  | "quantityInvalid"
  | "samePart"
  | "priceInvalid"
  | "salesPriceRequired";

export const MAX_PART_ROWS = 10;

/** A purchase price as the field shows it in the UI language. */
export function priceText(value: unknown, language: string): string {
  if (value === null || value === undefined || value === "") return "";
  const text = Number(value).toFixed(2);
  return language.startsWith("de") ? text.replace(".", ",") : text;
}

export function emptyPart(key: number, unitCost = ""): PartDraft {
  return { key, number: "", perUnit: "1", unitCost, name: "", listPrice: "", salesPrice: "" };
}

export function initialDraft(item: PurchaseOrderItem, language: string): ReplacementDraft {
  return {
    kind: null,
    units: String(openRemainder(item)).replace(".", language.startsWith("de") ? "," : "."),
    parts: [emptyPart(0, priceText(item.unit_cost, language))],
    others: {},
    source: "SUPPLIER_CONFIRMATION",
    remember: false,
  };
}

/** Whether the typed number is the successor the catalog already knows. */
export function isKnownSuccessor(number: string, preview: ReplacementPreview | undefined): boolean {
  return Boolean(preview?.successor && preview.successor.sku.toLowerCase() === number.trim().toLowerCase());
}

/** Only one ordered part replaced by one new part can apply "always". */
export function canRemember(draft: ReplacementDraft): boolean {
  return draft.parts.length === 1 && Object.keys(draft.others).length === 0;
}

type Built<T> = { value: T; reason: null } | { value: null; reason: ReplacementReason };

const fail = (reason: ReplacementReason) => ({ value: null, reason });

function readPrice(text: string, language: string): { value: number | undefined; invalid: boolean } {
  if (!text.trim()) return { value: undefined, invalid: false };
  const value = parseLocalizedAmount(text, language);
  return { value: value ?? undefined, invalid: value === null || value < 0 };
}

function readUnits(text: string, item: PurchaseOrderItem): number | null {
  const { value } = checkQuantity(text, item.catalog_item?.unit);
  return value !== null && value <= openRemainder(item) ? value : null;
}

function buildPart(
  part: PartDraft,
  preview: ReplacementPreview | undefined,
  units: number,
  item: PurchaseOrderItem,
  language: string,
): Built<ReplacementPartRequest> {
  if (!part.number.trim()) return fail("numberRequired");
  if (!preview) return fail("checking");
  if (preview.match?.catalogItemId === item.catalog_item_id) return fail("samePart");
  const perUnit = parseQuantityInput(part.perUnit);
  if (perUnit === null || perUnit <= 0) return fail("quantityInvalid");
  const quantity = Math.round(units * perUnit * 1000) / 1000;
  const cost = readPrice(part.unitCost, language);
  const list = readPrice(part.listPrice, language);
  const sales = readPrice(part.salesPrice, language);
  if (cost.invalid || list.invalid || sales.invalid) return fail("priceInvalid");
  if (preview.match) {
    return { value: { catalogItemId: preview.match.catalogItemId, quantity, unitCost: cost.value }, reason: null };
  }
  if (list.value === undefined && sales.value === undefined) return fail("salesPriceRequired");
  return {
    value: {
      sku: part.number.trim(),
      name: part.name.trim() || undefined,
      quantity,
      unitCost: cost.value,
      listPrice: list.value,
      salesPrice: sales.value,
    },
    reason: null,
  };
}

function buildOldLines(
  draft: ReplacementDraft,
  item: PurchaseOrderItem,
  items: PurchaseOrderItem[],
): Built<ReplacementRequest["oldLines"]> {
  const chosen: [PurchaseOrderItem | undefined, string][] = [
    [item, draft.units],
    ...Object.entries(draft.others).map(
      ([id, text]): [PurchaseOrderItem | undefined, string] => [items.find((line) => line.id === id), text],
    ),
  ];
  const lines: ReplacementRequest["oldLines"] = [];
  for (const [line, text] of chosen) {
    const quantity = line ? readUnits(text, line) : null;
    if (!line || quantity === null) return fail("quantityInvalid");
    lines.push({ itemId: line.id, quantity, expectedReplaced: line.quantity_replaced ?? 0 });
  }
  return { value: lines, reason: null };
}

/** The request of the dialog, or why it cannot be saved yet. `previews` belong to the part rows, in order. */
export function buildReplacement(
  draft: ReplacementDraft,
  previews: (ReplacementPreview | undefined)[],
  item: PurchaseOrderItem,
  items: PurchaseOrderItem[],
  language: string,
): Built<ReplacementRequest> {
  const first = draft.parts[0];
  if (!first.number.trim()) return fail("numberRequired");
  if (!previews[0]) return fail("checking");
  if (draft.kind !== "replacement" && !isKnownSuccessor(first.number, previews[0])) return fail("kindRequired");
  const oldLines = buildOldLines(draft, item, items);
  if (oldLines.reason !== null) return oldLines;
  const newParts: ReplacementPartRequest[] = [];
  for (const [index, part] of draft.parts.entries()) {
    const built = buildPart(part, previews[index], oldLines.value[0].quantity, item, language);
    if (built.reason !== null) return built;
    newParts.push(built.value);
  }
  return {
    value: {
      source: draft.source,
      oldLines: oldLines.value,
      newParts,
      remember: draft.remember && canRemember(draft),
    },
    reason: null,
  };
}

/** "Apply the known successor": the whole open quantity, one new unit per old one, the old purchase price. */
export function successorRequest(
  item: PurchaseOrderItem,
  successorId: string,
  source: ReplacementSource,
): ReplacementRequest {
  const quantity = openRemainder(item);
  return {
    source,
    oldLines: [{ itemId: item.id, quantity, expectedReplaced: item.quantity_replaced ?? 0 }],
    newParts: [
      {
        catalogItemId: successorId,
        quantity,
        ...(item.unit_cost === null || item.unit_cost === undefined ? {} : { unitCost: Number(item.unit_cost) }),
      },
    ],
  };
}

/** Whether "Replace part" is offered for a line of this order. */
export function canReplaceLine(status: string, item: PurchaseOrderItem): boolean {
  return status !== "COMPLETED" && status !== "CANCELLED" && openRemainder(item) > 0;
}

/** A replaced line or its replacement keeps its quantity and cannot be deleted (undo first). */
export function hasReplacement(item: PurchaseOrderItem): boolean {
  return Boolean(item.replaced_by?.length || item.replaces?.length);
}

/** The replacements of a line that can still be undone: nothing of the new part arrived or changed. */
export function undoableReplacements(status: string, item: PurchaseOrderItem): string[] {
  if (status === "CANCELLED" || item.quantity_received > 0 || (item.quantity_replaced ?? 0) > 0) return [];
  return [...new Set((item.replaces ?? []).map((link) => link.replacementId))];
}
