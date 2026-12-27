import { useDeferredValue, useState } from "react";
import type { PurchaseOrderItem } from "@/api/types";
import { formatQuantityInput } from "@/lib/format";
import type { OverDeliveryDecision } from "./ReceiveOverDelivery";
import { openRemainder } from "./ReceiveQuantityInput";
import {
  lineQuantityName,
  readReceiveQuantities,
  type ReceiveTexts,
} from "./receive-quantities";
import { findScannedLines, matchesQuery, pickScanLine } from "./receive-scan";
import { useReceivePrices } from "./receive-prices";

export type ScanFeedback =
  | { kind: "added"; item: string; quantity: string }
  | { kind: "complete"; item: string }
  | { kind: "unknown"; code: string };

/** Everything typed or scanned on a receive screen; the search only hides lines, never their quantities. */
export function useReceiveEntry(items: PurchaseOrderItem[]) {
  const [texts, setTexts] = useState<ReceiveTexts>({});
  const [decisions, setDecisions] = useState<Record<string, OverDeliveryDecision>>({});
  const [query, setQuery] = useState("");
  const [feedback, setFeedback] = useState<ScanFeedback | null>(null);
  /** The line of the last scan; `count` makes a repeated scan scroll again. */
  const [scanned, setScanned] = useState<{ id: string; count: number } | null>(null);
  const quantities = readReceiveQuantities(items, texts);
  const prices = useReceivePrices(items);
  const filter = useDeferredValue(query);

  const search = (next: string) => {
    setQuery(next);
    setFeedback(null);
  };

  /** Enter of the scanner or keyboard: counts the part up by 1, or names the unknown code. */
  const scan = (code: string) => {
    const matches = findScannedLines(items, code);
    if (matches.length === 0) {
      // A typed search that shows lines is not an unknown code.
      if (code.trim() && !items.some((item) => openRemainder(item) > 0 && matchesQuery(item, code))) {
        // Emptied: the next scan starts clean and every line shows again.
        setQuery("");
        setFeedback({ kind: "unknown", code: code.trim() });
      }
      return;
    }
    setQuery("");
    const line = pickScanLine(matches, quantities);
    if (!line) {
      setFeedback({ kind: "complete", item: lineQuantityName(matches[0], code) });
      return;
    }
    const quantity = formatQuantityInput((quantities[line.id] || 0) + 1);
    setTexts((previous) => ({ ...previous, [line.id]: quantity }));
    setScanned((previous) => ({ id: line.id, count: (previous?.count ?? 0) + 1 }));
    setFeedback({ kind: "added", item: lineQuantityName(line, code), quantity });
  };

  const reset = () => {
    setTexts({});
    setDecisions({});
    prices.reset();
    search("");
    setScanned(null);
  };

  return {
    texts,
    setTexts,
    quantities,
    decisions,
    prices,
    setQuantity: (itemId: string, text: string) => setTexts((previous) => ({ ...previous, [itemId]: text })),
    setDecision: (itemId: string, decision: OverDeliveryDecision) =>
      setDecisions((previous) => ({ ...previous, [itemId]: decision })),
    query,
    search,
    scan,
    feedback,
    scanned,
    // Clearing is immediate: a scan scrolls to its line in the same render as the full list.
    visibleItems: items.filter((item) => matchesQuery(item, query && filter)),
    reset,
  };
}

export type ReceiveEntry = ReturnType<typeof useReceiveEntry>;
