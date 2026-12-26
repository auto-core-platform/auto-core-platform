import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { throwHttpError } from "@/lib/error-utils";
import { i18n } from "@/lib/i18n";
import { fetchWithAuth } from "./client";
import { counterPartKeys } from "./counter-part-keys";
import type { components } from "./generated/openapi";
import { inventoryKeys } from "./inventory";
import { purchaseOrderKeys } from "./purchase-orders";
import { salesOrderKeys } from "./sales-orders";
import { purchaseInvoiceKeys } from "./usePurchaseInvoices";
import { workshopKeys } from "./workshop/keys";

export type ReplacementPreview = components["schemas"]["ReplacementPreviewDto"];
export type ReplacementRequest = components["schemas"]["CreateReplacementDto"];
export type ReplacementPartRequest = components["schemas"]["ReplacementPartDto"];
export type ReplacementSource = ReplacementRequest["source"];

const PO_API = "/api/purchase-orders";

async function fetchPreview(orderId: string, itemId: string, number: string): Promise<ReplacementPreview> {
  const query = number ? `?${new URLSearchParams({ number })}` : "";
  const res = await fetchWithAuth(`${PO_API}/${orderId}/items/${itemId}/replacement-preview${query}`);
  if (!res.ok) await throwHttpError(res, i18n.t("finance:purchaseOrders.replacement.loadFailed"));
  return res.json();
}

/** One preview per typed part number; under the order's `detail` key, so a change of the order refetches it. */
export function useReplacementPreviews(orderId: string, itemId: string, numbers: string[]) {
  return useQueries({
    queries: numbers.map((number) => ({
      queryKey: purchaseOrderKeys.replacementPreview(orderId, itemId, number),
      queryFn: () => fetchPreview(orderId, itemId, number),
    })),
  });
}

/** A replacement moves order lines, reservations, counter lines and (with "always") the catalog. */
function useInvalidateReplacement() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      [
        purchaseOrderKeys.all,
        inventoryKeys.all,
        purchaseInvoiceKeys.unbilledAll(),
        counterPartKeys.all,
        workshopKeys.all,
        salesOrderKeys.all,
      ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
}

export function useReplacePart() {
  const invalidate = useInvalidateReplacement();
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, "replace-part"],
    mutationFn: async ({ orderId, request }: { orderId: string; request: ReplacementRequest }) => {
      const res = await fetchWithAuth(`${PO_API}/${orderId}/replacements`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      });
      if (!res.ok) await throwHttpError(res, i18n.t("finance:purchaseOrders.replacement.saveFailed"));
    },
    // Also after a refusal: "changed meanwhile" must show the current order.
    onSettled: invalidate,
  });
}

export function useUndoReplacement() {
  const invalidate = useInvalidateReplacement();
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, "undo-replacement"],
    mutationFn: async ({ orderId, replacementId }: { orderId: string; replacementId: string }) => {
      const res = await fetchWithAuth(`${PO_API}/${orderId}/replacements/${replacementId}`, { method: "DELETE" });
      if (!res.ok) await throwHttpError(res, i18n.t("finance:purchaseOrders.replacement.undoFailed"));
    },
    onSettled: invalidate,
  });
}
