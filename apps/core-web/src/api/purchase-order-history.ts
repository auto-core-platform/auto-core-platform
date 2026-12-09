import { useInfiniteQuery } from "@tanstack/react-query";
import { throwHttpError } from "@/lib/error-utils";
import { i18n } from "@/lib/i18n";
import type { components } from "./generated/openapi";
import { fetchWithAuth } from "./client";
import { purchaseOrderKeys } from "./purchase-orders";

export type PurchaseOrderHistoryEvent =
  components["schemas"]["PurchaseOrderHistoryEventDto"];
type PurchaseOrderHistoryPage =
  components["schemas"]["PurchaseOrderHistoryResponseDto"];

/** Under the detail key, so every refresh of the order (edit, send, receive) refreshes its history too. */
const historyKey = (id: string) =>
  [...purchaseOrderKeys.detail(id), "history"] as const;

/** Newest first, a page per cursor. */
export function usePurchaseOrderHistory(id: string) {
  return useInfiniteQuery({
    queryKey: historyKey(id),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }): Promise<PurchaseOrderHistoryPage> => {
      const query = pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : "";
      const res = await fetchWithAuth(
        `/api/purchase-orders/${id}/history${query}`,
      );
      if (!res.ok) {
        await throwHttpError(
          res,
          i18n.t("common:apiErrors.purchaseOrders.historyFailed"),
        );
      }
      return (await res.json()) as PurchaseOrderHistoryPage;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: !!id,
  });
}
