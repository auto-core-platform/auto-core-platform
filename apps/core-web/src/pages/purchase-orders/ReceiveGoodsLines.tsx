import { Fragment, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ListChecksIcon } from "lucide-react";
import type { PurchaseOrderItem } from "@/api/types";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useIsBelowWidth } from "@/hooks/use-mobile";
import { LineJobTarget, ReceiveTarget, receiveTargetOf } from "./JobReservationLink";
import { ReceivePriceInput } from "./ReceivePriceInput";
import type { ReceivePriceTexts } from "./receive-prices";
import { ReceiveQuantityButton } from "./ReceiveQuantityButton";
import { ReceiveQuantityInput, openRemainder } from "./ReceiveQuantityInput";
import { OverDeliveryChoice, overDeliveryExcess, type OverDeliveryDecision } from "./ReceiveOverDelivery";
import {
  allRemaining,
  lineQuantityName,
  quantityTexts,
  readReceiveQuantity,
  type ReceiveQuantities,
  type ReceiveTexts,
} from "./receive-quantities";
import { formatQuantity, formatQuantityInput } from "@/lib/format";

/** Same breakpoint as the dialog's full-screen mode (`sm`). */
const PHONE_BREAKPOINT = 640;

export interface ReceiveLinesProps {
  items: PurchaseOrderItem[];
  texts: ReceiveTexts;
  quantities: ReceiveQuantities;
  prices: ReceivePriceTexts;
  decisions: Record<string, OverDeliveryDecision>;
  /** Name of the chosen target warehouse; null while none is chosen. */
  warehouseName: string | null;
  needsWarehouse: boolean;
  /** The next confirm repeats a request whose answer was lost: there is nothing to decide. */
  isRetry: boolean;
  onQuantity: (itemId: string, text: string) => void;
  onPrice: (itemId: string, text: string) => void;
  onDecision: (itemId: string, decision: OverDeliveryDecision) => void;
  /** "Of which complained" under a line. */
  renderComplaint: (item: PurchaseOrderItem, full: boolean) => ReactNode;
}

/** SKU (never broken mid-token), name, job link and receive target of one line. No link to the part here. */
function ReceiveLineInfo({ item, full, quantity, warehouseName, needsWarehouse }: Pick<ReceiveLinesProps, "warehouseName" | "needsWarehouse"> & { item: PurchaseOrderItem; full: boolean; quantity: number | undefined }) {
  return (
    <>
      <div className="whitespace-nowrap font-medium">{item.catalog_item?.sku}</div>
      <div className="text-sm text-muted-foreground">{item.catalog_item?.name}</div>
      <LineJobTarget item={item} />
      <ReceiveTarget item={item} surplusOnly={full} quantity={quantity} warehouseName={warehouseName} needsWarehouse={needsWarehouse} />
    </>
  );
}

function ReceiveLineInputs({ item, text = "", onQuantity }: { item: PurchaseOrderItem; text: string | undefined; onQuantity: ReceiveLinesProps["onQuantity"] }) {
  const { t } = useTranslation("finance");
  return (
    <ReceiveQuantityInput
      label={t("purchaseOrders.detail.receiveDialog.quantityLabel", {
        item: lineQuantityName(item, t("shared.unknownItem")),
      })}
      id={`receive-qty-error-${item.id}`}
      value={text}
      error={readReceiveQuantity(item, text).error}
      onChange={(next) => onQuantity(item.id, next)}
    />
  );
}

function TakeRestButton({ remaining, itemId, onQuantity }: { remaining: number; itemId: string; onQuantity: ReceiveLinesProps["onQuantity"] }) {
  const { t } = useTranslation("finance");
  return (
    <ReceiveQuantityButton variant="outline" onClick={() => onQuantity(itemId, formatQuantityInput(remaining))}>
      <ListChecksIcon aria-hidden="true" className="size-4" />
      <span className="sr-only">{t("purchaseOrders.detail.receiveDialog.takeRest")}</span>
    </ReceiveQuantityButton>
  );
}

/** Something arrived and nothing is open: only a surplus delivery can still be booked on it (AUT-3292). */
function isFullLine(item: PurchaseOrderItem): boolean {
  return item.quantity_received > 0 && openRemainder(item) <= 0;
}

/** The open lines, plus the full ones when asked for or already filled in. */
function shownLines(props: ReceiveLinesProps & { showFull: boolean }) {
  return props.items
    .filter((item) => openRemainder(item) > 0 || (isFullLine(item) && (props.showFull || Boolean(props.texts[item.id]))))
    .map((item) => ({
      item,
      full: isFullLine(item),
      remaining: Math.max(openRemainder(item), 0),
      excess: overDeliveryExcess(item, props.quantities[item.id] ?? 0),
    }));
}

function LineOverDelivery({ line, decisions, onDecision }: Pick<ReceiveLinesProps, "decisions" | "onDecision"> & { line: ReturnType<typeof shownLines>[number] }) {
  const { item, full, excess } = line;
  return (
    <OverDeliveryChoice
      itemId={item.id}
      excess={excess}
      value={decisions[item.id]}
      onChange={onDecision}
      acceptOnly={full}
      surplusToStock={!full && receiveTargetOf(item).kind !== "stock"}
    />
  );
}

/** "Receive all" fills the open lines; an order with nothing open has no such button. */
export function ReceiveAllButton({ items, onFill }: { items: PurchaseOrderItem[]; onFill: (texts: ReceiveTexts) => void }) {
  const { t } = useTranslation("finance");
  if (!items.some((item) => openRemainder(item) > 0)) return null;
  return (
    <div className="flex justify-end pt-4">
      <ReceiveQuantityButton variant="secondary" onClick={() => onFill(quantityTexts(allRemaining(items)))}>
        {t("purchaseOrders.detail.receiveDialog.receiveAll")}
      </ReceiveQuantityButton>
    </div>
  );
}

function ReceiveLineTable(props: ReceiveLinesProps & { showFull: boolean }) {
  const { t } = useTranslation("finance");
  const { onQuantity } = props;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("columns.item")}</TableHead>
          <TableHead className="text-right">{t("columns.remaining")}</TableHead>
          <TableHead className="w-[150px] text-right">
            {t("purchaseOrders.detail.receiveDialog.receiveNow")}
          </TableHead>
          <TableHead className="w-[130px] text-right">
            {t("purchaseOrders.detail.receiveDialog.price")}
          </TableHead>
          <TableHead className="w-12 sm:w-[140px]">
            <span className="max-sm:sr-only">{t("purchaseOrders.detail.receiveDialog.takeRest")}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {shownLines(props).map((line) => { const { item, full, remaining, excess } = line; return (
          <Fragment key={item.id}>
            <TableRow>
              <TableCell>
                <ReceiveLineInfo item={item} full={full} quantity={props.quantities[item.id]} warehouseName={props.warehouseName} needsWarehouse={props.needsWarehouse} />
              </TableCell>
              <TableCell className="text-right">{formatQuantity(remaining)}</TableCell>
              <TableCell>
                <ReceiveLineInputs item={item} text={props.texts[item.id]} onQuantity={onQuantity} />
              </TableCell>
              <TableCell>
                <ReceivePriceInput item={item} text={props.prices[item.id]} onChange={props.onPrice} />
              </TableCell>
              <TableCell>
                {!full && <TakeRestButton remaining={remaining} itemId={item.id} onQuantity={onQuantity} />}
              </TableCell>
            </TableRow>
            <TableRow>
              <TableCell colSpan={5} className="py-1">
                {props.renderComplaint(item, full)}
              </TableCell>
            </TableRow>
            {excess > 0 && !props.isRetry && (
              <TableRow>
                <TableCell colSpan={5}>
                  <LineOverDelivery line={line} decisions={props.decisions} onDecision={props.onDecision} />
                </TableCell>
              </TableRow>
            )}
          </Fragment>
        ); })}
      </TableBody>
    </Table>
  );
}

/** Phone layout: one card per line, so nothing is clipped at 375 px. */
function ReceiveLineCards(props: ReceiveLinesProps & { showFull: boolean }) {
  const { t } = useTranslation("finance");
  const { onQuantity } = props;
  return (
    <ul data-testid="receive-line-cards" className="divide-y rounded-md border">
      {shownLines(props).map((line) => { const { item, full, remaining, excess } = line; return (
        <li key={item.id} className="space-y-2 p-3">
          <ReceiveLineInfo item={item} full={full} quantity={props.quantities[item.id]} warehouseName={props.warehouseName} needsWarehouse={props.needsWarehouse} />
          <div className="text-sm text-muted-foreground">
            {t("columns.remaining")}: <span className="font-medium text-foreground">{formatQuantity(remaining)}</span>
          </div>
          <div className="grid grid-cols-[1fr_auto] items-center gap-2">
            <ReceiveLineInputs item={item} text={props.texts[item.id]} onQuantity={onQuantity} />
            {!full && <TakeRestButton remaining={remaining} itemId={item.id} onQuantity={onQuantity} />}
          </div>
          <div className="grid grid-cols-[auto_1fr] items-center gap-2 text-sm text-muted-foreground">
            <span aria-hidden="true">{t("purchaseOrders.detail.receiveDialog.price")}</span>
            <ReceivePriceInput item={item} text={props.prices[item.id]} onChange={props.onPrice} />
          </div>
          {props.renderComplaint(item, full)}
          {excess > 0 && !props.isRetry && (
            <LineOverDelivery line={line} decisions={props.decisions} onDecision={props.onDecision} />
          )}
        </li>
      ); })}
    </ul>
  );
}

export function ReceiveLines(props: ReceiveLinesProps) {
  const { t } = useTranslation("finance");
  const isPhone = useIsBelowWidth(PHONE_BREAKPOINT);
  const [showFull, setShowFull] = useState(false);
  const hasOpen = props.items.some((item) => openRemainder(item) > 0);
  const canToggle = hasOpen && props.items.some(isFullLine);
  const Lines = isPhone ? ReceiveLineCards : ReceiveLineTable;
  return (
    <div className="space-y-2">
      {/* With nothing open the full lines are all there is to show. */}
      <Lines {...props} showFull={showFull || !hasOpen} />
      {canToggle && (
        <Button variant="outline" className="min-h-11" data-action-exempt="ui-state" aria-expanded={showFull} onClick={() => setShowFull(!showFull)}>
          {t(showFull ? "purchaseOrders.detail.receiveDialog.hideFull" : "purchaseOrders.detail.receiveDialog.showFull")}
        </Button>
      )}
    </div>
  );
}
