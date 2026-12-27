import { useTranslation } from "react-i18next";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { InfoHint } from "@/components/ui/info-hint";
import type { PurchaseOrderItem } from "@/api/types";
import { openRemainder } from "./ReceiveQuantityInput";

export type OverDeliveryDecision = "ACCEPT" | "REJECT";

/** Units entered beyond the open rest of a line (0 when within the rest). */
export function overDeliveryExcess(item: PurchaseOrderItem, entered: number): number {
  const rest = openRemainder(item);
  return entered > rest ? entered - rest : 0;
}

/** True while an excess line still lacks the accept/return decision. */
export function hasUndecidedExcess(
  items: PurchaseOrderItem[],
  quantities: Record<string, number>,
  decisions: Record<string, OverDeliveryDecision>,
): boolean {
  return items.some((item) => {
    if (overDeliveryExcess(item, quantities[item.id] ?? 0) <= 0) return false;
    // A full line has no open rest to book, so only "accept" settles it.
    return openRemainder(item) > 0 ? !decisions[item.id] : decisions[item.id] !== "ACCEPT";
  });
}

export function OverDeliveryChoice({
  itemId,
  excess,
  value,
  onChange,
  acceptOnly = false,
  surplusToStock = false,
}: {
  itemId: string;
  excess: number;
  value: OverDeliveryDecision | undefined;
  onChange: (itemId: string, decision: OverDeliveryDecision) => void;
  /** A full line: there is no open rest a return could book. */
  acceptOnly?: boolean;
  /** A line bought for a job: an accepted surplus does not go to the job. */
  surplusToStock?: boolean;
}) {
  const { t } = useTranslation("finance");
  const shown = Math.round(excess * 1000) / 1000;
  const options: { decision: OverDeliveryDecision; label: string }[] = [
    { decision: "ACCEPT", label: t("purchaseOrders.detail.receiveDialog.overDelivery.accept") },
    { decision: "REJECT", label: t("purchaseOrders.detail.receiveDialog.overDelivery.reject") },
  ];
  const offered = acceptOnly ? options.slice(0, 1) : options;
  return (
    <div
      role="group"
      aria-label={t("purchaseOrders.detail.receiveDialog.overDelivery.excess", { count: shown })}
      className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center"
      data-testid={`over-delivery-${itemId}`}
    >
      <span className="text-sm font-medium text-warning">
        {t("purchaseOrders.detail.receiveDialog.overDelivery.excess", { count: shown })}
      </span>
      <ToggleGroup
        type="single"
        variant="outline"
        className="max-sm:w-full"
        value={value ?? ""}
        onValueChange={(next) => {
          if (next === "ACCEPT" || next === "REJECT") onChange(itemId, next);
        }}
      >
        {offered.map(({ decision, label }) => (
          <ToggleGroupItem key={decision} value={decision} className="max-sm:min-h-11 max-sm:flex-1 max-sm:px-4">
            {label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {surplusToStock && value === "ACCEPT" && (
        <span className="text-sm text-muted-foreground">{t("purchaseOrders.detail.receiveDialog.overDelivery.toStock")}</span>
      )}
    </div>
  );
}

export function OverDeliveryHint({ undecided }: { undecided: boolean }) {
  const { t } = useTranslation("finance");
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      <span>
        {undecided
          ? t("purchaseOrders.detail.receiveDialog.overDelivery.pickDecision")
          : t("purchaseOrders.detail.receiveDialog.overDelivery.title")}
      </span>
      <InfoHint label={t("purchaseOrders.detail.receiveDialog.overDelivery.hintLabel")}>
        {t("purchaseOrders.detail.receiveDialog.overDelivery.explain")}
      </InfoHint>
    </div>
  );
}

/** Line note for the invoice check: units accepted into the order or returned to the vendor. */
export function OverDeliveryNote({ item }: { item: PurchaseOrderItem }) {
  const { t } = useTranslation("finance");
  // The API sends Prisma decimals as strings; i18next only pluralizes a numeric count.
  const accepted = Number(item.quantity_over_accepted ?? 0) || 0;
  const rejected = Number(item.quantity_rejected ?? 0) || 0;
  if (accepted <= 0 && rejected <= 0) return null;
  return (
    <div className="mt-1 text-xs text-warning" data-testid={`over-delivery-note-${item.id}`}>
      {accepted > 0 && (
        <div>{t("purchaseOrders.detail.overDelivery.accepted", { count: accepted })}</div>
      )}
      {rejected > 0 && (
        <div>{t("purchaseOrders.detail.overDelivery.rejected", { count: rejected })}</div>
      )}
    </div>
  );
}
