import { useCallback, useState } from "react";
import type { PurchaseOrder } from "@/api/types";
import { useAccess } from "@/access/use-access";
import { canUpdatePurchaseOrder } from "@/features/actions/action-role-predicates";

/**
 * Who may change the lines of a purchase order:
 * DRAFT is open, SENT/PARTIAL only after a deliberate unlock (the vendor already has the order),
 * COMPLETED and CANCELLED are read-only. Without `purchase.order.update` nothing is editable and there is no unlock.
 */
export function usePurchaseOrderEditAccess(po: PurchaseOrder | undefined) {
  const mayUpdate = canUpdatePurchaseOrder(useAccess());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [unlockedOrderId, setUnlockedOrderId] = useState<string | null>(null);
  const unlock = useCallback(() => {
    if (po) setUnlockedOrderId(po.id);
  }, [po]);

  const status = po?.status;
  const readOnly = status === "COMPLETED" || status === "CANCELLED";
  const needsUnlock = status === "SENT" || status === "PARTIAL";
  const editable =
    mayUpdate &&
    (status === "DRAFT" || (needsUnlock && unlockedOrderId === po?.id));

  return {
    editable,
    readOnly,
    cancelled: status === "CANCELLED",
    canUnlock: mayUpdate && needsUnlock && !editable,
    unlock,
    confirmOpen,
    setConfirmOpen,
  };
}

export type PurchaseOrderEditAccess = ReturnType<
  typeof usePurchaseOrderEditAccess
>;
