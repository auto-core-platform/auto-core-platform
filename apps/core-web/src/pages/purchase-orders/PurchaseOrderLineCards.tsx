import { hasReplacement, isEmptiedLine } from "@/features/actions/purchase-replacement-predicates";
import { useTranslation } from "react-i18next";
import type { PurchaseOrder } from "@/api/types";
import { motionDurationClass } from "@/lib/motion-tokens";
import { CancelLineButton } from "@/features/part-cancellations/CancelLineButton";
import { OverDeliveryNote } from "./ReceiveOverDelivery";
import { openRemainder } from "./ReceiveQuantityInput";
import { formatQuantity } from "@/lib/format";
import { formatLineTotal, purchaseOrderLineTotal } from "./purchase-order-total";
import { UnitCostCell } from "./PurchaseOrderUnitCostCell";
import {
  ItemNameCell,
  LineRemoveAction,
  LineSku,
  QuantityCell,
  useLineLabels,
  type LineViewProps,
  type useCancellableLines,
} from "./PurchaseOrderLineParts";
import type { PurchaseOrderLineEditing } from "./usePurchaseOrderLineEditing";

function Figure({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-end gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={className}>{children}</dd>
    </div>
  );
}

function LineCard({ orderId, item, highlighted, popped, editing, editable, onDelete, hasReceipts, cancellation, sentJobLine }: LineViewProps) {
  const { t } = useTranslation("finance");
  const { sku, name, isReceived } = useLineLabels(item);

  return (
    <li
      data-testid="po-line-card"
      className={`space-y-2 p-3 transition-colors ${motionDurationClass.ui} ${highlighted ? "bg-muted" : ""}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 text-sm">
          <div className="text-xs text-muted-foreground">
            <LineSku item={item} sku={sku} />
          </div>
          <ItemNameCell item={item} name={name} />
          <OverDeliveryNote item={item} />
        </div>
        {cancellation ? null : (
          <LineRemoveAction
            sentJobLine={sentJobLine}
            itemId={item.id}
            label={`${sku} ${name}`}
            disabled={isReceived || !editable || hasReplacement(item)}
            isReceived={isReceived || hasReceipts}
            onDelete={onDelete}
          />
        )}
      </div>
      <dl className="grid grid-cols-3 gap-2 text-sm">
        <Figure label={t("columns.ordered")}>
          <QuantityCell item={item} popped={popped} editing={editing} editable={editable && !hasReplacement(item)} />
        </Figure>
        <Figure label={t("columns.received")} className="font-medium text-success">
          {formatQuantity(item.quantity_received)}
        </Figure>
        <Figure label={t("columns.remaining")} className="text-warning">
          {formatQuantity(openRemainder(item))}
        </Figure>
      </dl>
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <Figure label={t("columns.cost")}>
          <UnitCostCell orderId={orderId} item={item} editable={editable} />
        </Figure>
        <Figure label={t("columns.total")} className="font-medium">
          <span data-testid="po-line-total">{formatLineTotal(purchaseOrderLineTotal(item))}</span>
        </Figure>
      </dl>
      {cancellation ? <CancelLineButton entry={cancellation} /> : null}
    </li>
  );
}

export function PurchaseOrderLineCards({
  po,
  highlightedRowId,
  poppedQtyRowId,
  editing,
  editable,
  onDelete,
  receiptedItemIds,
  cancellationOf,
}: {
  po: PurchaseOrder;
  highlightedRowId: string | null;
  poppedQtyRowId: string | null;
  editing: PurchaseOrderLineEditing;
  editable: boolean;
  onDelete: (itemId: string) => void;
  receiptedItemIds: ReadonlySet<string>;
  cancellationOf: ReturnType<typeof useCancellableLines>;
}) {
  if (po.items.length === 0) return null;
  return (
    <ul data-testid="po-line-cards" className="divide-y rounded-md border">
      {po.items.filter((item) => !isEmptiedLine(item)).map((item) => (
        <LineCard
          key={item.id}
          orderId={po.id}
          item={item}
          highlighted={highlightedRowId === item.id}
          popped={poppedQtyRowId === item.id}
          editing={editing}
          editable={editable}
          onDelete={onDelete}
          hasReceipts={receiptedItemIds.has(item.id)}
          {...cancellationOf(item)}
        />
      ))}
    </ul>
  );
}
