import { useTranslation } from "react-i18next";
import type { PurchaseOrderItem } from "@/api/types";

/** Lines without a purchase price (EK fehlt): they are marked, never valued at 0. */
export function countMissingCost(items: readonly Pick<PurchaseOrderItem, "unit_cost">[]): number {
  return items.filter((item) => item.unit_cost === null || item.unit_cost === undefined).length;
}

export function MissingCostNotice({
  items,
  context,
  active = true,
}: {
  items: readonly Pick<PurchaseOrderItem, "unit_cost">[];
  context: "send" | "receive" | "markSent";
  active?: boolean;
}) {
  const { t } = useTranslation("finance");
  const count = countMissingCost(items);
  if (!active || count === 0) return null;
  const key =
    context === "receive"
      ? "purchaseOrders.detail.receiveDialog.missingCost"
      : "purchaseOrders.detail.send.missingCost";
  return (
    <p role="status" data-testid={`po-missing-cost-${context}`} className="text-sm font-medium text-warning">
      {t(key, { count })}
    </p>
  );
}
