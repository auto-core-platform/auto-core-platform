import { keepPreviousData, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { PURCHASE_ORDER_SORT_FIELD_MAP } from "./purchase-order-status-filter";
import { EXPORT_REQUEST_TIMEOUT_MS } from '@/api/request-timeout'
import { throwHttpError } from "@/lib/error-utils";
import { i18n } from "@/lib/i18n";
import type { PurchaseOrder, PurchaseReceipt } from "./types";
import type { components } from "./generated/openapi";
import { fetchWithAuth } from "./client";
import { counterPartKeys } from "./counter-part-keys";
import { normalizePurchaseOrderDecimals } from "./purchase-order-decimals";
import type { DataTableQueryParams } from "@/hooks/useDataTableQuery";
import { buildDataTableUrl } from "./data-table-query";
import { inventoryKeys } from "./inventory";
import { purchaseInvoiceKeys } from "./usePurchaseInvoices";
import type { CursorListQueryParams } from "./cursor-list";
import { readOffsetPage } from "./cursor-recovery";
import { readScopedOffset, scopedOffsetKey } from "./offset-scope-gate";

const PO_API = "/api/purchase-orders";

export const purchaseOrderKeys = {
  all: ["purchase-orders"] as const,
  lists: () => [...purchaseOrderKeys.all, "list"] as const,
  list: (queryParams?: DataTableQueryParams) =>
    [...purchaseOrderKeys.lists(), queryParams] as const,
  /** Cursor chain, separate from the offset list so a page refresh never restarts the other mode. */
  cursorLists: () => [...purchaseOrderKeys.all, "cursor"] as const,
  cursorList: (params: CursorListQueryParams) =>
    [...purchaseOrderKeys.cursorLists(), params] as const,
  cappedCount: (filters: CursorListQueryParams) =>
    [...purchaseOrderKeys.all, "capped-count", filters] as const,
  statusCount: (digest: string | undefined, chip: string) =>
    [...purchaseOrderKeys.all, "status-count", digest, chip] as const,
  /** Refill proposals (AUT-3142): under `all`, so every order change re-reads them. */
  replenishment: () => [...purchaseOrderKeys.all, "replenishment"] as const,
  detail: (id: string) => [...purchaseOrderKeys.all, "detail", id] as const,
  /** Under `detail`, so a receipt booking that invalidates the order refreshes the list too. */
  receipts: (id: string) => [...purchaseOrderKeys.detail(id), "receipts"] as const,
  replacementPreview: (id: string, itemId: string, number: string) =>
    [...purchaseOrderKeys.detail(id), "replacement-preview", itemId, number] as const,
};

type PurchaseOrderListResponse = {
  data: PurchaseOrder[];
  meta: {
    total: number;
    page: number;
    pageSize: number;
    pageCount: number;
  };
};

export function usePurchaseOrders(
  queryParams?: DataTableQueryParams,
  /** Offset fallback under the scope gate. Cursor mode leaves this idle. */
  options?: { enabled?: boolean; offsetEpisodeKey?: string; fresh?: boolean; scopeDigest?: string },
) {
  const scopeDigest = options?.scopeDigest;
  return useQuery<PurchaseOrderListResponse>({
    queryKey: scopedOffsetKey(purchaseOrderKeys.list(queryParams), scopeDigest),
    enabled: options?.enabled ?? true,
    ...(options?.fresh ? { staleTime: 0 } : {}),
    queryFn: () =>
      readScopedOffset(scopeDigest, () =>
        readOffsetPage(options?.offsetEpisodeKey, queryParams?.page, async () => {
          const url = buildDataTableUrl(PO_API, queryParams, {
            sortFieldMap: PURCHASE_ORDER_SORT_FIELD_MAP,
            searchFallbackFilterFields: ["order_number"],
            exactFilterMap: { status: "status" },
          });

          const res = await fetchWithAuth(url);
          if (!res.ok) throw new Error("Failed to fetch purchase orders");
          return res.json();
        }),
      ),
    placeholderData: keepPreviousData,
  });
}

export function useCreatePO() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, "create"],
    mutationFn: async (data: {
      vendorId: string;
      items: { catalogItemId: string; quantity: number; unitCost?: number }[];
      /** The user confirmed parts of a brand the vendor is not assigned (AUT-4351). */
      confirmOtherBrands?: boolean;
    }) => {
      const res = await fetchWithAuth(PO_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        await throwHttpError(res, i18n.t("common:apiErrors.purchaseOrders.createFailed"));
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all });
    },
  });
}

export function usePurchaseOrder(id: string) {
  return useQuery({
    queryKey: purchaseOrderKeys.detail(id),
    queryFn: async () => {
      const res = await fetchWithAuth(`${PO_API}/${id}`);
      if (!res.ok) {
        await throwHttpError(res, i18n.t("common:apiErrors.purchaseOrders.fetchFailed"));
      }
      return normalizePurchaseOrderDecimals((await res.json()) as PurchaseOrder);
    },
    enabled: !!id,
  });
}

export function useSendPurchaseOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, "send"],
    mutationFn: async (input: { id: string; recipientEmail: string; language: "de" | "en"; resend?: boolean }) => {
      const res = await fetchWithAuth(`${PO_API}/${input.id}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipientEmail: input.recipientEmail, language: input.language, resend: input.resend }),
      });
      if (!res.ok) {
        await throwHttpError(res, i18n.t("common:apiErrors.purchaseOrders.sendFailed"));
      }
      return res.json();
    },
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.detail(id) });
      queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all });
    },
  });
}

/** AUT-3294: notes that the vendor was told about a change or cancellation on the phone. */
export function useSupplierInformedByPhone() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, "supplier-informed"],
    mutationFn: async (id: string) => {
      const res = await fetchWithAuth(`${PO_API}/${id}/supplier-informed`, {
        method: "POST",
      });
      if (!res.ok) {
        await throwHttpError(res, i18n.t("common:apiErrors.purchaseOrders.sendFailed"));
      }
      return res.json();
    },
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.detail(id) });
      queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all });
    },
  });
}

export async function fetchPurchaseOrderPdf(id: string, language: "de" | "en"): Promise<Blob> {
  const res = await fetchWithAuth(`${PO_API}/${id}/pdf?language=${language}`, { timeoutMs: EXPORT_REQUEST_TIMEOUT_MS });
  if (!res.ok) {
    await throwHttpError(res, i18n.t("common:apiErrors.purchaseOrders.pdfFailed"));
  }
  return res.blob();
}

export function useMarkPOSent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, "mark-sent"],
    mutationFn: async (id: string) => {
      const res = await fetchWithAuth(`${PO_API}/${id}/mark-as-sent`, {
        method: "POST",
      });
      if (!res.ok) {
        await throwHttpError(res, i18n.t("common:apiErrors.purchaseOrders.markSentFailed"));
      }
      return res.json();
    },
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.detail(id) });
      queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all });
    },
  });
}

/** Cancels a sent order with a mandatory reason (AUT-2575); the order stays in the list as CANCELLED. */
export function useCancelPurchaseOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, "cancel"],
    mutationFn: async ({ id, reason, complaintForBilledGoods }: { id: string; reason: string; complaintForBilledGoods?: boolean }) => {
      const res = await fetchWithAuth(`${PO_API}/${id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason, complaintForBilledGoods }),
      });
      if (!res.ok) {
        await throwHttpError(res, i18n.t("common:apiErrors.purchaseOrders.cancelFailed"));
      }
      return res.json();
    },
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.detail(id) });
      queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all });
    },
  });
}

/** Sets or clears (`null`) the expected delivery day (`YYYY-MM-DD`) of an order. */
export function useUpdatePODeliveryDate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, "update-delivery-date"],
    mutationFn: async ({ id, ...body }: { id: string; expectedDeliveryDate: string | null; confirmDeliveryDate?: boolean }) => {
      const res = await fetchWithAuth(`${PO_API}/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        await throwHttpError(res, i18n.t("common:apiErrors.purchaseOrders.updateDeliveryFailed"));
      }
      return res.json();
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.detail(variables.id) });
      queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all });
    },
  });
}

/** AUT-3299: saves (or clears with `null`) the remark to the supplier on a draft order. */
export function useUpdatePurchaseOrderNote() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, "update-supplier-note"],
    mutationFn: async ({ id, supplierNote }: { id: string; supplierNote: string | null }) => {
      const res = await fetchWithAuth(`${PO_API}/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ supplierNote }),
      });
      if (!res.ok) {
        await throwHttpError(res, i18n.t("common:apiErrors.purchaseOrders.noteFailed"));
      }
      return res.json();
    },
    onSuccess: (_, { id }) => queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.detail(id) }),
  });
}

export function usePurchaseOrderReceipts(orderId: string | undefined) {
  return useQuery<PurchaseReceipt[]>({
    queryKey: purchaseOrderKeys.receipts(orderId ?? ""),
    enabled: Boolean(orderId),
    queryFn: async () => {
      const res = await fetchWithAuth(`${PO_API}/${orderId}/receipts`);
      if (!res.ok) throw new Error("Failed to fetch purchase order receipts");
      return res.json();
    },
  });
}

/** Everything a changed or reversed receipt moves: order, its receipts and history, stock, billable rows. */
function useInvalidateReceipts() {
  const queryClient = useQueryClient();
  return (orderId: string) =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.detail(orderId) }),
      queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all }),
      queryClient.invalidateQueries({ queryKey: inventoryKeys.all }),
      queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.unbilledAll() }),
      queryClient.invalidateQueries({ queryKey: counterPartKeys.all }),
    ]);
}

export function useReverseReceipt() {
  const invalidate = useInvalidateReceipts();
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, "reverse-receipt"],
    mutationFn: async ({ orderId, receiptId, reason }: { orderId: string; receiptId: string; reason: string }) => {
      const res = await fetchWithAuth(`${PO_API}/${orderId}/receipts/${receiptId}/reverse`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      if (!res.ok) {
        await throwHttpError(res, i18n.t("common:apiErrors.purchaseOrders.reverseReceiptFailed"));
      }
    },
    // Also after a refusal: the reason next to the receipt may be new.
    onSettled: (_data, _error, variables) => invalidate(variables.orderId),
  });
}

export function useCorrectReceipt() {
  const invalidate = useInvalidateReceipts();
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, "correct-receipt"],
    mutationFn: async ({
      orderId,
      receiptId,
      changes,
    }: {
      orderId: string;
      receiptId: string;
      changes: { deliveryNoteNumber?: string; receivedOn?: string; note?: string };
    }) => {
      const res = await fetchWithAuth(`${PO_API}/${orderId}/receipts/${receiptId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
      });
      if (!res.ok) {
        await throwHttpError(res, i18n.t("common:apiErrors.purchaseOrders.correctReceiptFailed"));
      }
    },
    onSettled: (_data, _error, variables) => invalidate(variables.orderId),
  });
}

export function useReceiveGoods() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, "receive"],
    mutationFn: async ({
      orderId,
      items,
      warehouseRootId,
      deliveryNoteNumber,
      receivedOn,
      note,
      confirmDuplicateDeliveryNote,
      idempotencyKey,
      complaints,
      wrongParts,
    }: {
      orderId: string;
      /** One per opened receive dialog: the server books it once (AUT-3289). */
      idempotencyKey?: string;
      items: {
        itemId: string;
        quantity: number;
        locationId?: string;
        unitCost?: number;
        overDelivery?: "ACCEPT" | "REJECT";
      }[];
      warehouseRootId?: string;
      deliveryNoteNumber?: string;
      receivedOn?: string;
      note?: string;
      confirmDuplicateDeliveryNote?: boolean;
      complaints?: components["schemas"]["ReceiptComplaintDto"][];
      wrongParts?: components["schemas"]["WrongPartDto"][];
    }) => {
      const res = await fetchWithAuth(`${PO_API}/${orderId}/receive`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
        },
        body: JSON.stringify({
          items,
          warehouseRootId,
          deliveryNoteNumber,
          receivedOn,
          note,
          confirmDuplicateDeliveryNote,
          complaints,
          wrongParts,
        }),
      });
      if (!res.ok) {
        await throwHttpError(res, i18n.t("common:apiErrors.purchaseOrders.receiveFailed"));
      }
      return res.json();
    },
    onSuccess: (_, variables) =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: purchaseOrderKeys.detail(variables.orderId),
        }),
        // A receipt moves the order between status chips: list and counts must refetch.
        queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all }),
        queryClient.invalidateQueries({ queryKey: inventoryKeys.all }),
        queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.unbilledAll() }),
        queryClient.invalidateQueries({ queryKey: counterPartKeys.all }),
      ]),
  });
}

export function useAddPOItems() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, "add-items"],
    mutationFn: async ({
      orderId,
      items,
      confirmOtherBrands,
    }: {
      orderId: string;
      items: { catalogItemId: string; quantity: number; unitCost?: number }[];
      confirmOtherBrands?: boolean;
    }) => {
      const res = await fetchWithAuth(`${PO_API}/${orderId}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items, confirmOtherBrands }),
      });
      if (!res.ok) {
        await throwHttpError(res, i18n.t("common:apiErrors.purchaseOrders.addItemsFailed"));
      }
      return res.json();
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: purchaseOrderKeys.detail(variables.orderId),
      });
      queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all });
    },
  });
}

export function useUpdatePOItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, "update-item"],
    mutationFn: async ({
      orderId,
      itemId,
      updates,
    }: {
      orderId: string;
      itemId: string;
      updates: { quantity?: number; unitCost?: number; complaintForBilledGoods?: boolean };
    }) => {
      const res = await fetchWithAuth(`${PO_API}/${orderId}/items/${itemId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updates),
      });
      if (!res.ok) {
        await throwHttpError(res, i18n.t("common:apiErrors.purchaseOrders.updateItemFailed"));
      }
      return res.json();
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: purchaseOrderKeys.detail(variables.orderId),
      });
      queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all });
    },
  });
}

export function useDeletePOItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, "delete-item"],
    mutationFn: async ({
      orderId,
      itemId,
      complaintForBilledGoods,
    }: {
      orderId: string;
      itemId: string;
      complaintForBilledGoods?: boolean;
    }) => {
      const query = complaintForBilledGoods ? "?complaintForBilledGoods=true" : "";
      const res = await fetchWithAuth(`${PO_API}/${orderId}/items/${itemId}${query}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        await throwHttpError(res, i18n.t("common:apiErrors.purchaseOrders.deleteItemFailed"));
      }
      return res.json();
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: purchaseOrderKeys.detail(variables.orderId),
      });
      queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all });
    },
  });
}

export function useDeletePurchaseOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, "delete"],
    mutationFn: async (id: string) => {
      const res = await fetchWithAuth(`${PO_API}/${id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        await throwHttpError(res, i18n.t("common:apiErrors.purchaseOrders.deleteFailed"));
      }
      return id;
    },
    onSuccess: (id) => {
      // Drop the deleted order's detail/receipts first: invalidating them would refetch a 404.
      queryClient.removeQueries({ queryKey: purchaseOrderKeys.detail(id) });
      queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all });
    },
  });
}
