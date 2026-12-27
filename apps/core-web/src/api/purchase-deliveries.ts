import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { throwHttpError } from "@/lib/error-utils";
import { i18n } from "@/lib/i18n";
import { fetchWithAuth } from "./client";
import { normalizePurchaseOrderDecimals } from "./purchase-order-decimals";
import { purchaseOrderKeys, useInvalidateReceipts } from "./purchase-orders";
import type {
  DeliveryTargets,
  DeliveryVendor,
  OpenDelivery,
  ReceiveDeliveryRequest,
  ReceivedDelivery,
} from "./types";

const API = "/api/purchase-deliveries";

/** Under the purchase order key: every order change and receipt re-reads them. */
const deliveryKeys = {
  vendors: () => [...purchaseOrderKeys.all, "delivery", "vendors"] as const,
  open: (vendorId: string) => [...purchaseOrderKeys.all, "delivery", "open", vendorId] as const,
  targets: (orderId: string) => [...purchaseOrderKeys.detail(orderId), "targets"] as const,
};

async function getJson<T>(url: string): Promise<T> {
  const res = await fetchWithAuth(url);
  if (!res.ok) {
    await throwHttpError(res, i18n.t("common:apiErrors.purchaseOrders.fetchFailed"));
  }
  return (await res.json()) as T;
}

export function useDeliveryVendors() {
  return useQuery({
    queryKey: deliveryKeys.vendors(),
    queryFn: () => getJson<DeliveryVendor[]>(`${API}/vendors`),
  });
}

export function useOpenDelivery(vendorId: string) {
  return useQuery({
    queryKey: deliveryKeys.open(vendorId),
    enabled: Boolean(vendorId),
    queryFn: async () => {
      const data = await getJson<OpenDelivery>(`${API}/open?vendorId=${encodeURIComponent(vendorId)}`);
      return { ...data, orders: data.orders.map(normalizePurchaseOrderDecimals) };
    },
  });
}

export function useDeliveryTargets(orderId: string, enabled: boolean) {
  return useQuery({
    queryKey: deliveryKeys.targets(orderId),
    enabled,
    queryFn: () => getJson<DeliveryTargets>(`${API}/targets?orderId=${encodeURIComponent(orderId)}`),
  });
}

export function useReceiveDelivery() {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateReceipts();
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, "receive-delivery"],
    mutationFn: async ({ idempotencyKey, ...body }: ReceiveDeliveryRequest & { idempotencyKey?: string }) => {
      const res = await fetchWithAuth(API, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        await throwHttpError(res, i18n.t("common:apiErrors.purchaseOrders.receiveFailed"));
      }
      return (await res.json()) as ReceivedDelivery;
    },
    onSuccess: async (_, variables) => {
      await Promise.all(variables.orders.map(({ orderId }) => invalidate(orderId)));
      await queryClient.invalidateQueries({ queryKey: deliveryKeys.open(variables.vendorId) });
    },
  });
}
