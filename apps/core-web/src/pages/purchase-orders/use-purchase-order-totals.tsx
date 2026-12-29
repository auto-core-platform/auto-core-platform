import { useTranslation } from "react-i18next";
import type { PurchaseOrder } from "@/api/types";
import type { DocumentTotalsBarProps } from "@/components/document/DocumentTotalsBar";
import { formatCurrency } from "@/lib/format";
import { countMissingCost } from "./MissingCostNotice";
import { purchaseOrderOpenValue, purchaseOrderTotal } from "./purchase-order-total";

/** Net value of the order and what is not delivered yet. A line without a price makes both incomplete, never 0. */
export function usePurchaseOrderTotals(po: PurchaseOrder): Omit<DocumentTotalsBarProps, "primaryAction"> {
  const { t } = useTranslation("finance");
  const missingCost = countMissingCost(po.items);
  const value = (amount: number) => (missingCost > 0 ? t("purchaseOrders.detail.valueIncomplete") : formatCurrency(amount));
  const net = value(purchaseOrderTotal(po.items));
  const openValue = po.status === "CANCELLED" ? 0 : purchaseOrderOpenValue(po.items);
  const open = po.status === "CANCELLED" ? formatCurrency(0) : value(openValue);
  return {
    label: t("purchaseOrders.detail.totalNet"),
    leading: [
      // On a phone the second amount needs a line of its own: only while a part of the order is still open.
      { id: "open", label: t("purchaseOrders.detail.openValue"), text: open, testId: "po-open-value", onPhone: openValue > 0 && open !== net },
    ],
    net: { id: "net", label: t("purchaseOrders.detail.totalNet"), text: net, testId: "po-total-net" },
    hint:
      missingCost > 0 ? (
        <p className="text-xs text-warning" data-testid="po-lines-without-cost">
          {t("purchaseOrders.detail.linesWithoutCost", { count: missingCost })}
        </p>
      ) : null,
  };
}
