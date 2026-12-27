import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { useDeliveryVendors, useOpenDelivery, useReceiveDelivery } from "@/api/purchase-deliveries";
import type { DeliveryVendor, OpenDelivery, ReceiveDeliveryRequest } from "@/api/types";
import { BookedDeliveryNoteWarning } from "@/components/inventory/BookedDeliveryNoteWarning";
import { SubmitButtonPending } from "@/components/data-table/data-table-states";
import { PageHeader } from "@/components/layout/PageHeader";
import { guardDateSave } from "@/components/ui/date-guard";
import { DisabledReason, disabledReasonDescribedBy } from "@/components/ui/disabled-reason";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { Label } from "@/components/ui/label";
import { REQUIRED_LABEL_CLASS } from "@/components/ui/required-label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { getErrorCode, getErrorMessage } from "@/lib/error-utils";
import { ensureNamespaceLoaded } from "@/lib/i18n";
import { PHONE_TOUCH_CONTROLS } from "@/lib/touch-targets";
import { cn } from "@/lib/utils";
import { MissingCostNotice } from "./MissingCostNotice";
import { ReceiveDocumentFields, useReceiveDocument } from "./ReceiveDocumentFields";
import { ReceiveAllButton, ReceiveLines } from "./ReceiveGoodsLines";
import { OverDeliveryHint, hasUndecidedExcess, overDeliveryExcess } from "./ReceiveOverDelivery";
import { ReceiveScanField } from "./ReceiveScanField";
import { ReceiveWarehouseSelect } from "./ReceiveWarehouseSelect";
import { hasInvalidQuantity, hasReceiveQuantity } from "./receive-quantities";
import { receiptLines, receiveBlockedReason } from "./receive-request";
import { useReceiveWarehouse } from "./receive-warehouse";
import { useReceiveEntry } from "./useReceiveEntry";
import { useReceiptSubmit } from "./useReceiveSubmit";

function VendorSelect({ vendors, value, onChange }: { vendors: DeliveryVendor[]; value: string; onChange: (id: string) => void }) {
  const { t } = useTranslation("finance");
  return (
    <div className="grid gap-2">
      <Label htmlFor="delivery-vendor" className={REQUIRED_LABEL_CLASS}>
        {t("purchaseOrders.incoming.vendor")}
      </Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id="delivery-vendor" aria-required="true" className="min-h-11 w-full justify-between text-left">
          <SelectValue placeholder={t("purchaseOrders.incoming.vendorPlaceholder")} />
        </SelectTrigger>
        <SelectContent>
          {vendors.map((vendor) => (
            <SelectItem key={vendor.id} value={vendor.id} className="min-h-11">
              {t("purchaseOrders.incoming.vendorOption", { name: vendor.name, count: vendor.openOrders })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** The delivery date hint (AUT-3305) compares with the newest order that gets goods. */
function newestOrderDate(orders: OpenDelivery["orders"], quantities: Record<string, number>): string {
  const receiving = orders.filter((order) => order.items.some((item) => (quantities[item.id] ?? 0) > 0));
  return (receiving.length > 0 ? receiving : orders)
    .map((order) => order.createdAt)
    .reduce((newest, createdAt) => (createdAt > newest ? createdAt : newest));
}

/** Lines of every open order of one supplier, booked together with one delivery note. */
function DeliveryForm({ vendorId, delivery }: { vendorId: string; delivery: OpenDelivery }) {
  const { t } = useTranslation("finance");
  const items = delivery.orders.flatMap((order) => order.items);
  const orderNumbers = new Map(
    delivery.orders.flatMap((order) => order.items.map((item) => [item.id, order.order_number] as const)),
  );
  const entry = useReceiveEntry(items);
  const { locations, warehouses, needsWarehouse, warehouseId, setWarehouseId } = useReceiveWarehouse(true);
  const receiveDocument = useReceiveDocument();
  const targetWarehouse =
    warehouses.find((warehouse) => warehouse.id === warehouseId) ??
    (warehouses.length === 1 ? warehouses[0] : undefined);
  const undecided = hasUndecidedExcess(items, entry.quantities, entry.decisions);
  // On the mutation: booking the last open line unmounts this form before `mutate` callbacks would run.
  const booking = useReceiveDelivery(() => toast.success(t("purchaseOrders.incoming.booked")));
  const receipt = useReceiptSubmit<ReceiveDeliveryRequest>(booking, {
    open: true,
    input: JSON.stringify([vendorId, entry.texts, entry.prices.texts, entry.decisions, warehouseId, receiveDocument.payload]),
    invalidReason: receiveBlockedReason(t, {
      needsWarehouse,
      warehouseId,
      invalid: hasInvalidQuantity(entry.quantities),
      invalidPrice: entry.prices.invalid(entry.quantities),
      hasQuantity: hasReceiveQuantity(entry.quantities),
      undecided,
    }),
    offlineHint: t("purchaseOrders.detail.receiveDialog.offlineQueued"),
    deliveryNoteNumber: receiveDocument.values.deliveryNoteNumber,
    submitLabel: t("actions.confirmReceipt"),
  });
  const hasExcess = items.some((item) => overDeliveryExcess(item, entry.quantities[item.id] ?? 0) > 0);

  const startOver = () => {
    entry.reset();
    receiveDocument.reset();
  };

  const handleSubmit = () => {
    const orders = delivery.orders
      .map((order) => ({
        orderId: order.id,
        items: receiptLines(order.items, entry, delivery.targets, warehouseId),
      }))
      .filter((order) => order.items.length > 0);
    receipt.submit(
      {
        vendorId,
        orders,
        ...receiveDocument.payload,
        ...(needsWarehouse ? { warehouseRootId: warehouseId } : {}),
      },
      {
        onSuccess: startOver,
        onError: (error) => {
          toast.error(getErrorMessage(error, t("purchaseOrders.detail.toast.receiveFailed")));
          // An earlier try with this key did book: enter what is still open again, under a new key.
          if (getErrorCode(error) === "IDEMPOTENCY_KEY_REUSED") {
            receipt.renewKey();
            startOver();
          }
        },
      },
    );
  };

  return (
    <div className="space-y-4">
      <ReceiveScanField entry={entry} />
      <ReceiveWarehouseSelect warehouses={warehouses} value={warehouseId} onChange={setWarehouseId} />
      <ReceiveAllButton items={items} onFill={entry.setTexts} />
      <ReceiveLines
        items={entry.visibleItems}
        texts={entry.texts}
        quantities={entry.quantities}
        decisions={entry.decisions}
        prices={entry.prices.texts}
        onPrice={entry.prices.setPrice}
        warehouseName={targetWarehouse?.name ?? null}
        needsWarehouse={needsWarehouse}
        targets={delivery.targets}
        warehouseId={warehouseId}
        orderNumberOf={(itemId) => orderNumbers.get(itemId)}
        scanned={entry.scanned}
        isRetry={receipt.isRetry}
        onQuantity={entry.setQuantity}
        onDecision={entry.setDecision}
      />
      {hasExcess && !receipt.isRetry && <OverDeliveryHint undecided={undecided} />}
      <MissingCostNotice items={entry.prices.priced()} context="receive" />
      <ReceiveDocumentFields
        values={receiveDocument.values}
        orderedAt={newestOrderDate(delivery.orders, entry.quantities)}
        onChange={receiveDocument.setValues}
      />
      <BookedDeliveryNoteWarning booked={receipt.booked} />
      <div className="grid gap-1">
        <SubmitButtonPending
          pending={receipt.isPending}
          label={receipt.submitLabel}
          onClick={guardDateSave(handleSubmit)}
          disabled={locations.isLoading || receipt.blockedReason !== null}
          describedBy={disabledReasonDescribedBy("delivery-confirm-reason", receipt.reasonLine)}
          className="min-h-11 sm:justify-self-start"
        />
        <DisabledReason id="delivery-confirm-reason" reason={receipt.reasonLine} />
      </div>
    </div>
  );
}

function Notice({ text }: { text: string }) {
  return (
    <Empty>
      <EmptyDescription>{text}</EmptyDescription>
    </Empty>
  );
}

/** Loading, failure or nothing to receive; empty while a delivery is there to book. */
function DeliveryStatus({
  vendors,
  delivery,
}: {
  vendors: ReturnType<typeof useDeliveryVendors>;
  delivery: ReturnType<typeof useOpenDelivery>;
}) {
  const { t } = useTranslation("finance");
  if (vendors.isLoading || delivery.isLoading) return <Skeleton className="h-11 w-full" />;
  if (vendors.isError || delivery.isError) return <Notice text={t("purchaseOrders.incoming.loadError")} />;
  const nothingOpen = vendors.data?.length === 0 || delivery.data?.orders.length === 0;
  return nothingOpen ? <Notice text={t("purchaseOrders.incoming.empty")} /> : null;
}

/** AUT-3300 "Lieferung einbuchen": supplier, scan, one delivery note, one booking. */
export default function DeliveryReceiptPage() {
  const { t } = useTranslation("finance");
  useEffect(() => {
    void ensureNamespaceLoaded("finance");
  }, []);
  const [searchParams, setSearchParams] = useSearchParams();
  const vendorId = searchParams.get("vendorId") ?? "";
  const vendors = useDeliveryVendors();
  const delivery = useOpenDelivery(vendorId);
  return (
    <div className={cn("mx-auto w-full max-w-3xl space-y-6", PHONE_TOUCH_CONTROLS)}>
      <PageHeader title={t("purchaseOrders.incoming.title")} />
      {vendors.data && vendors.data.length > 0 ? (
        <VendorSelect
          vendors={vendors.data}
          value={vendorId}
          onChange={(id) => setSearchParams({ vendorId: id }, { replace: true })}
        />
      ) : null}
      <DeliveryStatus vendors={vendors} delivery={delivery} />
      {delivery.data && delivery.data.orders.length > 0 ? (
        <DeliveryForm key={vendorId} vendorId={vendorId} delivery={delivery.data} />
      ) : null}
    </div>
  );
}
