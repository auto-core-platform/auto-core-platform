import { useState } from "react";
import type { PurchaseOrderItem } from "@/api/types";
import {
  complaintPayload,
  goodQuantities,
  wrongPartPayload,
  wrongPartState,
  type ComplaintDraft,
  type ComplaintDrafts,
  type WrongPartDraft,
} from "./receive-complaints";
import { hasInvalidQuantity, hasReceiveQuantity, type ReceiveQuantities } from "./receive-quantities";

/** Complaints and wrong parts typed into one receive dialog (AUT-3298). */
export function useReceiveComplaints(items: PurchaseOrderItem[], delivered: ReceiveQuantities) {
  const [complaints, setComplaints] = useState<ComplaintDrafts>({});
  const [wrongParts, setWrongParts] = useState<WrongPartDraft[]>([]);
  const complaintItems = complaintPayload(items, complaints);
  const wrongItems = wrongPartPayload(wrongParts);
  const good = goodQuantities(items, delivered, complaints);
  return {
    complaints,
    wrongParts,
    good,
    /** A quantity that cannot be booked, or a wrong part row that is not complete. */
    invalid: hasInvalidQuantity(good) || wrongParts.some((draft) => wrongPartState(draft) === "invalid"),
    /** Something arrived: good units, complained units or wrong parts. */
    hasQuantity: hasReceiveQuantity(good) || complaintItems.length > 0 || wrongItems.length > 0,
    payload: {
      ...(complaintItems.length > 0 ? { complaints: complaintItems } : {}),
      ...(wrongItems.length > 0 ? { wrongParts: wrongItems } : {}),
    },
    /** The same, with the delivery price of each complained line. */
    pricedPayload: (priceFields: (itemId: string) => { unitCost?: number }) => ({
      ...(complaintItems.length > 0
        ? { complaints: complaintItems.map((line) => ({ ...line, ...priceFields(line.itemId) })) }
        : {}),
      ...(wrongItems.length > 0 ? { wrongParts: wrongItems } : {}),
    }),
    setComplaint: (itemId: string, draft: ComplaintDraft | undefined) =>
      setComplaints((previous) => {
        const next = { ...previous };
        if (draft) next[itemId] = draft;
        else delete next[itemId];
        return next;
      }),
    setWrongParts,
    reset: () => {
      setComplaints({});
      setWrongParts([]);
    },
  };
}
