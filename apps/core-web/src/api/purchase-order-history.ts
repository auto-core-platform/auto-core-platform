import { useQuery } from "@tanstack/react-query";
import { throwHttpError } from "@/lib/error-utils";
import { i18n } from "@/lib/i18n";
import type { components } from "./generated/openapi";
import { fetchWithAuth } from "./client";
import { purchaseOrderKeys } from "./purchase-orders";

export type PurchaseOrderHistoryEvent =
  components["schemas"]["PurchaseOrderHistoryEventDto"];
type PurchaseOrderHistory =
  components["schemas"]["PurchaseOrderHistoryResponseDto"];

/** Under the detail key, so every refresh of the order (edit, send, receive) refreshes its history too. */
const historyKey = (id: string) =>
  [...purchaseOrderKeys.detail(id), "history"] as const;

export function usePurchaseOrderHistory(id: string) {
  return useQuery({
    queryKey: historyKey(id),
    queryFn: async (): Promise<PurchaseOrderHistoryEvent[]> => {
      const res = await fetchWithAuth(`/api/purchase-orders/${id}/history`);
      if (!res.ok) {
        await throwHttpError(
          res,
          i18n.t("common:apiErrors.purchaseOrders.historyFailed"),
        );
      }
      return ((await res.json()) as PurchaseOrderHistory).data;
    },
    enabled: !!id,
  });
}
