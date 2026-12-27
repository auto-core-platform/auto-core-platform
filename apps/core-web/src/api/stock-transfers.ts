import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { dashboardWidgetKeys } from "@/features/dashboard-widgets/dashboard-widget-keys";
import { i18n } from "@/lib/i18n";
import { fetchWithAuth } from "./client";
import { throwHttpError } from "@/lib/error-utils";
import type { components } from "./generated/openapi";

type StockTransferListParams = { page?: number; limit?: number; status?: string; workshopOrderId?: string };

export const stockTransferKeys = {
  all: ["stock-transfers"] as const,
  list: (params: StockTransferListParams = {}) =>
    [...stockTransferKeys.all, "list", params] as const,
  openSteps: (siteId: string) => [...stockTransferKeys.all, "open-steps", siteId] as const,
  detail: (transferId: string) =>
    [...stockTransferKeys.all, "detail", transferId] as const,
  history: (transferId: string) =>
    [...stockTransferKeys.all, "history", transferId] as const,
} as const;

export type StockTransfer = components["schemas"]["StockTransferResponseDto"];
export type StockTransferHistoryEvent =
  components["schemas"]["StockTransferHistoryEventDto"];
export type CreateStockTransferPayload =
  components["schemas"]["CreateStockTransferDto"];
export type UpdateStockTransferPayload =
  components["schemas"]["UpdateStockTransferDto"];
export type ApproveStockTransferPayload =
  components["schemas"]["ApproveStockTransferDto"];
export type RejectStockTransferPayload =
  components["schemas"]["RejectStockTransferDto"];
export type CancelStockTransferPayload =
  components["schemas"]["CancelStockTransferDto"];
export type ShipStockTransferPayload =
  components["schemas"]["ShipStockTransferDto"];
export type ReceiveStockTransferPayload =
  components["schemas"]["ReceiveStockTransferDto"];
export type ReturnStockTransferPayload =
  components["schemas"]["ReturnStockTransferDto"];
export type FoundStockTransferPayload =
  components["schemas"]["FoundStockTransferDto"];
export type WriteOffStockTransferPayload =
  components["schemas"]["WriteOffStockTransferDto"];
export type AcceptReturnStockTransferPayload =
  components["schemas"]["AcceptReturnStockTransferDto"];

const STOCK_TRANSFER_API = "/api/stock-transfers";


async function parseStockTransferResponse(response: Response, fallbackMessage: string) {
  if (!response.ok) {
    // Keeps the body (`code`, `lineId`, params) so the page can name the failing position.
    await throwHttpError(response, fallbackMessage);
  }
  return (await response.json()) as StockTransfer;
}

async function settleStockTransferMutation(
  queryClient: ReturnType<typeof useQueryClient>,
  transfer: StockTransfer,
) {
  queryClient.setQueryData(stockTransferKeys.detail(transfer.id), transfer);
  // The dashboard widget counts the list's rows, so it goes stale with them (also without a socket).
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: stockTransferKeys.all }),
    queryClient.invalidateQueries({ queryKey: dashboardWidgetKeys.source("stock-transfers") }),
  ]);
}

export function useStockTransfers(params: StockTransferListParams = {}) {
  return useQuery<StockTransfer[]>({
    queryKey: stockTransferKeys.list(params),
    queryFn: async () => {
      const searchParams = new URLSearchParams();
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined) searchParams.set(key, String(value));
      }
      const query = searchParams.toString();
      const response = await fetchWithAuth(
        query ? `${STOCK_TRANSFER_API}?${query}` : STOCK_TRANSFER_API,
      );
      if (!response.ok) throw new Error(i18n.t("inventory:stockTransfers.errors.listLoadFailed"));
      return (await response.json()) as StockTransfer[];
    },
  });
}

/** Transfer steps waiting at one site, counted by the server (AUT-1682). */
export function useStockTransferOpenSteps(siteId: string) {
  return useQuery<number>({
    queryKey: stockTransferKeys.openSteps(siteId),
    queryFn: async () => {
      const response = await fetchWithAuth(
        `${STOCK_TRANSFER_API}/open-steps?siteId=${encodeURIComponent(siteId)}`,
      );
      if (!response.ok) throw new Error(i18n.t("inventory:stockTransfers.errors.listLoadFailed"));
      const body = (await response.json()) as components["schemas"]["StockTransferOpenStepsResponseDto"];
      return body.count;
    },
  });
}

export function useStockTransfer(transferId: string) {
  return useQuery<StockTransfer>({
    queryKey: stockTransferKeys.detail(transferId),
    enabled: Boolean(transferId),
    queryFn: async () => {
      const response = await fetchWithAuth(
        `${STOCK_TRANSFER_API}/${transferId}`,
      );
      if (!response.ok) throw new Error(i18n.t("inventory:stockTransfers.errors.detailLoadFailed"));
      return (await response.json()) as StockTransfer;
    },
  });
}

export function useStockTransferHistory(transferId: string) {
  return useQuery<StockTransferHistoryEvent[]>({
    queryKey: stockTransferKeys.history(transferId),
    enabled: Boolean(transferId),
    queryFn: async () => {
      const response = await fetchWithAuth(
        `${STOCK_TRANSFER_API}/${transferId}/history`,
      );
      if (!response.ok) throw new Error(i18n.t("inventory:stockTransfers.errors.historyLoadFailed"));
      return (await response.json()) as StockTransferHistoryEvent[];
    },
  });
}

export function useCreateStockTransfer() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: [...stockTransferKeys.all, "create"],
    mutationFn: async (payload: CreateStockTransferPayload) => {
      const response = await fetchWithAuth(STOCK_TRANSFER_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      return parseStockTransferResponse(response, i18n.t("inventory:stockTransfers.errors.createFailed"));
    },
    onSuccess: (transfer) => settleStockTransferMutation(queryClient, transfer),
  });
}

/** AUT-3553: edits a requested transfer. A conflict reloads it, so the page shows what happened. */
export function useUpdateStockTransfer(transferId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: [...stockTransferKeys.all, "update"],
    mutationFn: async (payload: UpdateStockTransferPayload) => {
      const response = await fetchWithAuth(`${STOCK_TRANSFER_API}/${transferId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      return parseStockTransferResponse(response, i18n.t("inventory:stockTransfers.errors.updateFailed"));
    },
    onSuccess: (transfer) => settleStockTransferMutation(queryClient, transfer),
    onError: () => queryClient.invalidateQueries({ queryKey: stockTransferKeys.all }),
  });
}

export function useApproveStockTransfer(transferId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: [...stockTransferKeys.all, "approve"],
    mutationFn: async (payload: ApproveStockTransferPayload) => {
      const response = await fetchWithAuth(
        `${STOCK_TRANSFER_API}/${transferId}/approve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      return parseStockTransferResponse(response, i18n.t("inventory:stockTransfers.errors.approveFailed"));
    },
    onSuccess: (transfer) => settleStockTransferMutation(queryClient, transfer),
    // AUT-3553: the request may have been edited meanwhile; show the current one.
    onError: () => queryClient.invalidateQueries({ queryKey: stockTransferKeys.all }),
  });
}

export function useRejectStockTransfer(transferId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: [...stockTransferKeys.all, "reject"],
    mutationFn: async (payload: RejectStockTransferPayload) => {
      const response = await fetchWithAuth(
        `${STOCK_TRANSFER_API}/${transferId}/reject`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      return parseStockTransferResponse(response, i18n.t("inventory:stockTransfers.errors.rejectFailed"));
    },
    onSuccess: (transfer) => settleStockTransferMutation(queryClient, transfer),
  });
}

export function useCancelStockTransfer(transferId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: [...stockTransferKeys.all, "cancel"],
    mutationFn: async (payload: CancelStockTransferPayload) => {
      const response = await fetchWithAuth(
        `${STOCK_TRANSFER_API}/${transferId}/cancel`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      return parseStockTransferResponse(response, i18n.t("inventory:stockTransfers.errors.cancelFailed"));
    },
    onSuccess: (transfer) => settleStockTransferMutation(queryClient, transfer),
  });
}

export function useShipStockTransfer(transferId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: [...stockTransferKeys.all, "ship"],
    mutationFn: async (payload: ShipStockTransferPayload) => {
      const response = await fetchWithAuth(
        `${STOCK_TRANSFER_API}/${transferId}/ship`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      return parseStockTransferResponse(response, i18n.t("inventory:stockTransfers.errors.shipFailed"));
    },
    onSuccess: (transfer) => settleStockTransferMutation(queryClient, transfer),
  });
}

export function useReceiveStockTransfer(transferId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: [...stockTransferKeys.all, "receive"],
    mutationFn: async (payload: ReceiveStockTransferPayload) => {
      const response = await fetchWithAuth(
        `${STOCK_TRANSFER_API}/${transferId}/receive`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      return parseStockTransferResponse(response, i18n.t("inventory:stockTransfers.errors.receiveFailed"));
    },
    onSuccess: (transfer) => settleStockTransferMutation(queryClient, transfer),
  });
}

export function useReturnStockTransfer(transferId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: [...stockTransferKeys.all, "return"],
    mutationFn: async (payload: ReturnStockTransferPayload) => {
      const response = await fetchWithAuth(
        `${STOCK_TRANSFER_API}/${transferId}/return`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      return parseStockTransferResponse(response, i18n.t("inventory:stockTransfers.errors.returnFailed"));
    },
    onSuccess: (transfer) => settleStockTransferMutation(queryClient, transfer),
  });
}

/** AUT-3542: resolves "not arrived" quantities as found or lost. */
function useClarificationMutation<TPayload>(transferId: string, outcome: "found" | "write-off") {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: [...stockTransferKeys.all, outcome],
    mutationFn: async (payload: TPayload) => {
      const response = await fetchWithAuth(`${STOCK_TRANSFER_API}/${transferId}/${outcome}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      return parseStockTransferResponse(response, i18n.t("inventory:stockTransfers.errors.resolveFailed"));
    },
    onSuccess: (transfer) => settleStockTransferMutation(queryClient, transfer),
  });
}

export function useFoundStockTransfer(transferId: string) {
  return useClarificationMutation<FoundStockTransferPayload>(transferId, "found");
}

export function useWriteOffStockTransfer(transferId: string) {
  return useClarificationMutation<WriteOffStockTransferPayload>(transferId, "write-off");
}

export function useAcceptReturnStockTransfer(transferId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: [...stockTransferKeys.all, "accept-return"],
    mutationFn: async (payload: AcceptReturnStockTransferPayload) => {
      const response = await fetchWithAuth(
        `${STOCK_TRANSFER_API}/${transferId}/accept-return`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      return parseStockTransferResponse(response, i18n.t("inventory:stockTransfers.errors.acceptReturnFailed"));
    },
    onSuccess: (transfer) => settleStockTransferMutation(queryClient, transfer),
  });
}

export type StockTransferDocumentKind = "packing-slip" | "delivery-note";

/** On-demand PDF (no storage): packing slip from APPROVED, delivery note from SHIPPED. */
export async function downloadStockTransferDocument(
  transferId: string,
  kind: StockTransferDocumentKind,
): Promise<Blob> {
  const response = await fetchWithAuth(`${STOCK_TRANSFER_API}/${transferId}/document/${kind}`, {
    headers: { Accept: "application/pdf" },
    cache: "no-store",
  });
  if (!response.ok) await throwHttpError(response);
  return response.blob();
}
