import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useUndoReplacement } from "@/api/purchase-replacements";
import type { PurchaseOrder } from "@/api/types";
import { can } from "@/access/access";
import { useAccess } from "@/access/use-access";
import { ENTITY_ACTION_IDS, executeEntityAction, type EntityActionDefinition } from "@/features/actions/entity-action";
import { getErrorMessage } from "@/lib/error-utils";
import type { ReplacementLineActions } from "./replacement-line-actions";

/** State of the "replace part" dialog and the confirmed undo, for the order page. */
export function usePartReplacement(po: PurchaseOrder | undefined) {
  const { t } = useTranslation("finance");
  const access = useAccess();
  const [itemId, setItemId] = useState<string | null>(null);
  const { mutate: undo } = useUndoReplacement();
  const allowed = can(access, "purchase.order.receive");
  const orderId = po?.id;
  const status = po?.status;

  const lineActions = useMemo<ReplacementLineActions | null>(() => {
    if (!allowed || !orderId || !status) return null;
    const onUndo = (replacementId: string) => {
      const action: EntityActionDefinition<{ replacementId: string }, Record<string, never>> = {
        id: ENTITY_ACTION_IDS.purchaseOrderUndoReplacement,
        kind: "run",
        label: t("purchaseOrders.replacement.undo"),
        destructive: true,
        confirm: {
          title: t("purchaseOrders.replacement.undo"),
          description: t("purchaseOrders.replacement.undoConfirm"),
          confirmLabel: t("purchaseOrders.replacement.undo"),
        },
        isAllowed: () => true,
        isEnabled: () => true,
        run: (record) => {
          undo(
            { orderId, replacementId: record.replacementId },
            {
              onSuccess: () => toast.success(t("purchaseOrders.replacement.undone")),
              onError: (error) => toast.error(getErrorMessage(error, t("purchaseOrders.replacement.undoFailed"))),
            },
          );
        },
      };
      executeEntityAction(action, { replacementId }, {});
    };
    return { status, onReplace: setItemId, onUndo };
  }, [allowed, orderId, status, t, undo]);

  return { itemId, open: setItemId, close: () => setItemId(null), lineActions };
}
