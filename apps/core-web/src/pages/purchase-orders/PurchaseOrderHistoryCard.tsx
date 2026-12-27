import { useTranslation } from "react-i18next";
import {
  usePurchaseOrderHistory,
  type PurchaseOrderHistoryEvent,
} from "@/api/purchase-order-history";
import { LoadMoreButton } from "@/components/list/LoadMoreButton";
import { DataTableFetchError } from "@/components/data-table/data-table-states";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  formatCurrency,
  formatDate,
  formatDateTime,
  formatQuantity,
} from "@/lib/format";

const EVENT_TITLE_KEYS = {
  ORDER_CREATED: "purchaseOrders.detail.history.event.ORDER_CREATED",
  ORDER_SENT: "purchaseOrders.detail.history.event.ORDER_SENT",
  ORDER_RESENT: "purchaseOrders.detail.history.event.ORDER_RESENT",
  CHANGE_SENT: "purchaseOrders.detail.history.event.CHANGE_SENT",
  CANCELLATION_SENT: "purchaseOrders.detail.history.event.CANCELLATION_SENT",
  SUPPLIER_INFORMED_BY_PHONE:
    "purchaseOrders.detail.history.event.SUPPLIER_INFORMED_BY_PHONE",
  ORDER_CANCELLED: "purchaseOrders.detail.history.event.ORDER_CANCELLED",
  ITEM_ADDED: "purchaseOrders.detail.history.event.ITEM_ADDED",
  ITEM_REMOVED: "purchaseOrders.detail.history.event.ITEM_REMOVED",
  QUANTITY_CHANGED: "purchaseOrders.detail.history.event.QUANTITY_CHANGED",
  PRICE_CHANGED: "purchaseOrders.detail.history.event.PRICE_CHANGED",
  GOODS_RECEIVED: "purchaseOrders.detail.history.event.GOODS_RECEIVED",
  DELIVERY_PRICE_CHANGED:
    "purchaseOrders.detail.history.event.DELIVERY_PRICE_CHANGED",
  GOODS_RECEIPT_REVERSED:
    "purchaseOrders.detail.history.event.GOODS_RECEIPT_REVERSED",
  RECEIPT_DELIVERY_NOTE_CORRECTED:
    "purchaseOrders.detail.history.event.RECEIPT_DELIVERY_NOTE_CORRECTED",
  RECEIPT_DATE_CORRECTED:
    "purchaseOrders.detail.history.event.RECEIPT_DATE_CORRECTED",
  RECEIPT_NOTE_CORRECTED:
    "purchaseOrders.detail.history.event.RECEIPT_NOTE_CORRECTED",
} as const satisfies Record<PurchaseOrderHistoryEvent["type"], string>;

function EventTitle({ type }: { type: PurchaseOrderHistoryEvent["type"] }) {
  const { t } = useTranslation("finance");
  return <>{t(EVENT_TITLE_KEYS[type])}</>;
}

/** Old and new value of a corrected receipt field; an empty field shows as a dash. */
function ReceiptFieldChange({ event }: { event: PurchaseOrderHistoryEvent }) {
  const { t } = useTranslation("finance");
  if (!event.type.startsWith("RECEIPT_")) return null;
  const show = (value: string | null) =>
    value === null
      ? "—"
      : event.type === "RECEIPT_DATE_CORRECTED"
        ? formatDate(value)
        : value;
  return (
    <>
      {t("purchaseOrders.detail.history.change", {
        from: show(event.from),
        to: show(event.to),
      })}
    </>
  );
}

function ReversedDetail({ event }: { event: PurchaseOrderHistoryEvent }) {
  const { t } = useTranslation("finance");
  return (
    <>
      {t("purchaseOrders.detail.history.reversed", {
        quantity: formatQuantity(Math.abs(Number(event.to))),
      })}
      {event.reason && (
        <span className="block">
          {t("purchaseOrders.detail.history.reason", { reason: event.reason })}
        </span>
      )}
    </>
  );
}

/** Events that show an old and a new value, with how the value is written. */
const CHANGE_FORMATS: Partial<
  Record<PurchaseOrderHistoryEvent["type"], (value: string | null) => string>
> = {
  QUANTITY_CHANGED: formatQuantity,
  PRICE_CHANGED: formatCurrency,
  DELIVERY_PRICE_CHANGED: formatCurrency,
};

function EventDetail({ event }: { event: PurchaseOrderHistoryEvent }) {
  const { t } = useTranslation("finance");
  const { type, from, to } = event;
  const format = CHANGE_FORMATS[type];
  if (format) {
    return <>{t("purchaseOrders.detail.history.change", { from: format(from), to: format(to) })}</>;
  }
  switch (type) {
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
      return <ReversedDetail event={event} />;
    case "ORDER_CANCELLED":
      return event.reason ? (
        <>{t("purchaseOrders.detail.history.reason", { reason: event.reason })}</>
      ) : null;
    default:
      return <ReceiptFieldChange event={event} />;
  }
}

const EVENTS_WITHOUT_DETAIL: ReadonlySet<PurchaseOrderHistoryEvent["type"]> = new Set([
  "ORDER_CREATED",
  "ORDER_SENT",
  "ORDER_RESENT",
  "CHANGE_SENT",
  "CANCELLATION_SENT",
  "SUPPLIER_INFORMED_BY_PHONE",
]);

function HistoryEntry({ event }: { event: PurchaseOrderHistoryEvent }) {
  const { t } = useTranslation("finance");
  const hasDetail = !EVENTS_WITHOUT_DETAIL.has(event.type);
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
