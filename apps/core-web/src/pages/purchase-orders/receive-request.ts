import type { TFunction } from "i18next";
import type { DeliveryTargets, PurchaseOrderItem } from "@/api/types";
import { receiveTargetOf } from "./JobReservationLink";
import { overDeliveryExcess, type OverDeliveryDecision } from "./ReceiveOverDelivery";
import type { useReceivePrices } from "./receive-prices";
import { isFullLine, targetBinOf } from "./receive-scan";
import type { ReceiveQuantities } from "./receive-quantities";

interface ReceiveInput {
  quantities: ReceiveQuantities;
  decisions: Record<string, OverDeliveryDecision>;
  prices: Pick<ReturnType<typeof useReceivePrices>, "priceFields">;
}

/** Request lines of the entered quantities; plain stock goes to the bin the row shows. */
export function receiptLines(
  items: PurchaseOrderItem[],
  { quantities, decisions, prices }: ReceiveInput,
  targets: DeliveryTargets | undefined,
  warehouseId: string,
) {
  return items
    .filter((item) => (quantities[item.id] ?? 0) > 0)
    .map((item) => {
      const quantity = quantities[item.id];
      const decision = overDeliveryExcess(item, quantity) > 0 ? decisions[item.id] : undefined;
      // A surplus on a full line is plain stock, whatever job the line was bought for.
      const toStock = isFullLine(item) || receiveTargetOf(item).kind === "stock";
      const locationId = toStock ? targetBinOf(item, targets, warehouseId)?.locationId : undefined;
      return {
        itemId: item.id,
        quantity,
        ...prices.priceFields(item.id),
        ...(locationId ? { locationId } : {}),
        ...(decision ? { overDelivery: decision } : {}),
      };
    });
}

/** Why the receipt cannot be sent, as the line under the button; null when it can. */
export function receiveBlockedReason(
  t: TFunction<"finance">,
  state: {
    needsWarehouse: boolean;
    warehouseId: string;
    invalid: boolean;
    invalidPrice: boolean;
    hasQuantity: boolean;
    undecided: boolean;
  },
) {
  if (state.needsWarehouse && !state.warehouseId)
    return t("purchaseOrders.detail.receiveDialog.warehouseRequired");
  if (state.invalid)
    return t("purchaseOrders.detail.receiveDialog.quantityCheck");
  if (state.invalidPrice)
    return t("purchaseOrders.detail.receiveDialog.priceCheck");
  if (!state.hasQuantity)
    return t("purchaseOrders.detail.receiveDialog.quantityRequired");
  return state.undecided
    ? t("purchaseOrders.detail.receiveDialog.overDelivery.pickDecision")
    : null;
}
