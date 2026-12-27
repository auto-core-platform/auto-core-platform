import { useEffect, useState } from "react";
import { useUpdatePurchaseOrderNote } from "@/api/purchase-orders";
import type { PurchaseOrder } from "@/api/types";

/** The remark field of the send dialog: `save` writes it to the order before it is printed or sent. */
export function useSupplierNote(po: PurchaseOrder, open: boolean) {
  const [draft, setDraft] = useState<string | null>(null);
  const update = useUpdatePurchaseOrderNote();
  const stored = po.supplier_note ?? "";

  // A closed dialog forgets what was typed; the order holds what was saved.
  useEffect(() => {
    if (!open) setDraft(null);
  }, [open]);

  const value = draft ?? stored;
  const isDirty = value.trim() !== stored;
  const save = async () => {
    if (isDirty) await update.mutateAsync({ id: po.id, supplierNote: value.trim() || null });
  };

  return { value, setValue: setDraft, isDirty, save };
}
