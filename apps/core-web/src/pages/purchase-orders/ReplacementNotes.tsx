import { canReplaceLine, undoableReplacements } from "@/features/actions/purchase-replacement-predicates";
import { useContext } from "react";
import { useTranslation } from "react-i18next";
import type { PurchaseOrderItem } from "@/api/types";
import { Button } from "@/components/ui/button";
import { ENTITY_ACTION_IDS } from "@/features/actions/entity-action";
import { formatQuantity } from "@/lib/format";
import { ReplacementLineActionsContext } from "./replacement-line-actions";

/** "Replaces A" / "replaced by B" under a line's part name, with the actions for it. */
export function ReplacementNotes({ item }: { item: PurchaseOrderItem }) {
  const { t } = useTranslation("finance");
  const actions = useContext(ReplacementLineActionsContext);
  const undoable = actions ? undoableReplacements(actions.status, item) : [];
  return (
    <>
      {(item.replaces ?? []).map((link) => (
        <p key={`${link.replacementId}-${link.itemId}`} className="text-xs text-muted-foreground">
          {t("purchaseOrders.replacement.replaces", { sku: link.sku })}
        </p>
      ))}
      {(item.replaced_by ?? []).map((link) => (
        <p key={`${link.replacementId}-${link.itemId}`} className="text-xs text-muted-foreground">
          {t("purchaseOrders.replacement.replacedBy", { sku: link.sku, quantity: formatQuantity(link.quantity) })}
        </p>
      ))}
      {actions ? (
        <div className="flex flex-wrap gap-x-4">
          {canReplaceLine(actions.status, item) ? (
            <Button
              variant="link"
              className="min-h-11 px-0 text-xs"
              data-action-id={ENTITY_ACTION_IDS.purchaseOrderReplacePart}
              aria-label={`${t("purchaseOrders.replacement.title")} ${item.catalog_item?.sku ?? ""}`}
              onClick={() => actions.onReplace(item.id)}
            >
              {t("purchaseOrders.replacement.title")}
            </Button>
          ) : null}
          {undoable.map((replacementId) => (
            <Button
              key={replacementId}
              variant="link"
              className="min-h-11 px-0 text-xs"
              data-action-id={ENTITY_ACTION_IDS.purchaseOrderUndoReplacement}
              aria-label={`${t("purchaseOrders.replacement.undo")} ${item.catalog_item?.sku ?? ""}`}
              onClick={() => actions.onUndo(replacementId)}
            >
              {t("purchaseOrders.replacement.undo")}
            </Button>
          ))}
        </div>
      ) : null}
    </>
  );
}
