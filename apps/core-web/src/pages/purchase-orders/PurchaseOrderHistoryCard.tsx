import { useTranslation } from "react-i18next";
import {
  usePurchaseOrderHistory,
  type PurchaseOrderHistoryEvent,
} from "@/api/purchase-order-history";
import { LoadMoreButton } from "@/components/list/LoadMoreButton";
import { DataTableFetchError } from "@/components/data-table/data-table-states";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency, formatDateTime, formatQuantity } from "@/lib/format";

const EVENT_TITLE_KEYS = {
  ORDER_CREATED: "purchaseOrders.detail.history.event.ORDER_CREATED",
  ORDER_SENT: "purchaseOrders.detail.history.event.ORDER_SENT",
  ORDER_CANCELLED: "purchaseOrders.detail.history.event.ORDER_CANCELLED",
  ITEM_ADDED: "purchaseOrders.detail.history.event.ITEM_ADDED",
  ITEM_REMOVED: "purchaseOrders.detail.history.event.ITEM_REMOVED",
  QUANTITY_CHANGED: "purchaseOrders.detail.history.event.QUANTITY_CHANGED",
  PRICE_CHANGED: "purchaseOrders.detail.history.event.PRICE_CHANGED",
  GOODS_RECEIVED: "purchaseOrders.detail.history.event.GOODS_RECEIVED",
  GOODS_RECEIPT_REVERSED:
    "purchaseOrders.detail.history.event.GOODS_RECEIPT_REVERSED",
} as const satisfies Record<PurchaseOrderHistoryEvent["type"], string>;

function EventTitle({ type }: { type: PurchaseOrderHistoryEvent["type"] }) {
  const { t } = useTranslation("finance");
  return <>{t(EVENT_TITLE_KEYS[type])}</>;
}

function EventDetail({ event }: { event: PurchaseOrderHistoryEvent }) {
  const { t } = useTranslation("finance");
  const { type, from, to } = event;
  switch (type) {
    case "QUANTITY_CHANGED":
      return (
        <>
          {t("purchaseOrders.detail.history.change", {
            from: formatQuantity(from),
            to: formatQuantity(to),
          })}
        </>
      );
    case "PRICE_CHANGED":
      return (
        <>
          {t("purchaseOrders.detail.history.change", {
            from: formatCurrency(from),
            to: formatCurrency(to),
          })}
        </>
      );
    case "ITEM_ADDED":
    case "ITEM_REMOVED":
      return (
        <>
          {t("purchaseOrders.detail.history.added", {
            quantity: formatQuantity(to),
            price: formatCurrency(from),
          })}
        </>
      );
    case "GOODS_RECEIVED":
      return (
        <>
          {t("purchaseOrders.detail.history.received", {
            quantity: formatQuantity(to),
          })}
        </>
      );
    case "GOODS_RECEIPT_REVERSED":
      return (
        <>
          {t("purchaseOrders.detail.history.reversed", {
            quantity: formatQuantity(Math.abs(Number(to))),
          })}
        </>
      );
    case "ORDER_CANCELLED":
      return event.reason ? (
        <>{t("purchaseOrders.detail.history.reason", { reason: event.reason })}</>
      ) : null;
    default:
      return null;
  }
}

function HistoryEntry({ event }: { event: PurchaseOrderHistoryEvent }) {
  const { t } = useTranslation("finance");
  const hasDetail =
    event.type !== "ORDER_CREATED" && event.type !== "ORDER_SENT";
  const actor = event.actor?.isSystem
    ? t("purchaseOrders.detail.history.system")
    : (event.actor?.name ?? t("purchaseOrders.detail.history.unknownActor"));
  return (
    <li className="min-w-0 space-y-0.5 break-words" data-testid="purchase-order-history-entry">
      <div className="font-medium">
        <EventTitle type={event.type} />
        {event.afterSent && (
          <span
            className="ml-2 text-xs font-normal text-warning"
            data-testid="po-history-after-sent"
          >
            {t("purchaseOrders.detail.history.afterSent")}
          </span>
        )}
      </div>
      {event.itemLabel && (
        <div className="text-muted-foreground">{event.itemLabel}</div>
      )}
      {hasDetail && (
        <div>
          <EventDetail event={event} />
        </div>
      )}
      <div className="text-muted-foreground">
        {actor} · {formatDateTime(event.occurredAt)}
      </div>
    </li>
  );
}

export function PurchaseOrderHistoryCard({ orderId }: { orderId: string }) {
  const { t } = useTranslation("finance");
  const {
    data,
    isLoading,
    isError,
    refetch,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = usePurchaseOrderHistory(orderId);
  // Goods receipts have their own card ("Wareneingänge"): the history does not list them twice.
  const events =
    data?.pages
      .flatMap((page) => page.data)
      .filter((event) => event.type !== "GOODS_RECEIVED") ?? [];

  return (
    <Card data-testid="purchase-order-history-card">
      <CardHeader>
        <CardTitle className="text-base font-semibold">
          {t("purchaseOrders.detail.history.title")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {isError ? (
          <DataTableFetchError
            message={t("purchaseOrders.detail.history.loadError")}
            onRetry={() => void refetch()}
          />
        ) : isLoading ? null : events.length > 0 || hasNextPage ? (
          <>
            <ol className="space-y-4">
              {events.map((event) => (
                <HistoryEntry key={event.id} event={event} />
              ))}
            </ol>
            {hasNextPage && (
              <LoadMoreButton
                isLoading={isFetchingNextPage}
                onLoadMore={() => void fetchNextPage()}
              />
            )}
          </>
        ) : (
          <p className="text-muted-foreground">
            {t("purchaseOrders.detail.history.empty")}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
