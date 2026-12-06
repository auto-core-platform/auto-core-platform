import { useCallback, useState } from "react";
import type { PurchaseOrder } from "@/api/types";

/**
 * Who may change the lines of a purchase order:
 * DRAFT is open, SENT/PARTIAL only after a deliberate unlock (the vendor already has the order),
 * COMPLETED is read-only.
 */
export function usePurchaseOrderEditAccess(po: PurchaseOrder | undefined) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [unlockedOrderId, setUnlockedOrderId] = useState<string | null>(null);
  const unlock = useCallback(() => {
    if (po) setUnlockedOrderId(po.id);
  }, [po]);

  const status = po?.status;
  const readOnly = status === "COMPLETED";
  const needsUnlock = status === "SENT" || status === "PARTIAL";
  const editable =
    status === "DRAFT" || (needsUnlock && unlockedOrderId === po?.id);

  return {
    editable,
    readOnly,
    canUnlock: needsUnlock && !editable,
    unlock,
    confirmOpen,
    setConfirmOpen,
  };
}

export type PurchaseOrderEditAccess = ReturnType<
  typeof usePurchaseOrderEditAccess
>;
