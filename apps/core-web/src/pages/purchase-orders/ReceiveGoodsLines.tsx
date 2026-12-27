import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { ListChecksIcon } from "lucide-react";
import type { PurchaseOrderItem } from "@/api/types";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useIsBelowWidth } from "@/hooks/use-mobile";
import { LineJobTarget, ReceiveTarget } from "./JobReservationLink";
import { ReceivePriceInput } from "./ReceivePriceInput";
import type { ReceivePriceTexts } from "./receive-prices";
import { ReceiveQuantityButton } from "./ReceiveQuantityButton";
import { ReceiveQuantityInput, openRemainder } from "./ReceiveQuantityInput";
import {
  OverDeliveryChoice,
  overDeliveryExcess,
  type OverDeliveryDecision,
} from "./ReceiveOverDelivery";
import {
  lineQuantityName,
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
  onQuantity: (itemId: string, text: string) => void;
  onPrice: (itemId: string, text: string) => void;
  onDecision: (itemId: string, decision: OverDeliveryDecision) => void;
}

/** SKU (never broken mid-token), name, job link and receive target of one line. No link to the part here. */
function ReceiveLineInfo({
  item,
  quantity,
  warehouseName,
  needsWarehouse,
}: Pick<ReceiveLinesProps, "warehouseName" | "needsWarehouse"> & {
  item: PurchaseOrderItem;
  quantity: number | undefined;
}) {
  return (
    <>
      <div className="whitespace-nowrap font-medium">
        {item.catalog_item?.sku}
      </div>
      <div className="text-sm text-muted-foreground">
        {item.catalog_item?.name}
      </div>
      <LineJobTarget item={item} />
      <ReceiveTarget
        item={item}
        quantity={quantity}
        warehouseName={warehouseName}
        needsWarehouse={needsWarehouse}
      />
    </>
  );
}

function ReceiveLineInputs({
  item,
  text = "",
  onQuantity,
}: {
  item: PurchaseOrderItem;
  text: string | undefined;
  onQuantity: ReceiveLinesProps["onQuantity"];
}) {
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

function TakeRestButton({
  remaining,
  itemId,
  onQuantity,
}: {
  remaining: number;
  itemId: string;
  onQuantity: ReceiveLinesProps["onQuantity"];
}) {
  const { t } = useTranslation("finance");
  return (
    <ReceiveQuantityButton
      variant="outline"
      onClick={() => onQuantity(itemId, formatQuantityInput(remaining))}
    >
      <ListChecksIcon aria-hidden="true" className="size-4" />
      <span className="sr-only">
        {t("purchaseOrders.detail.receiveDialog.takeRest")}
      </span>
    </ReceiveQuantityButton>
  );
}

function openLines(props: ReceiveLinesProps) {
  return props.items
    .map((item) => ({
      item,
      remaining: openRemainder(item),
      excess: overDeliveryExcess(item, props.quantities[item.id] ?? 0),
    }))
    .filter((line) => line.remaining > 0);
}

function ReceiveLineTable(props: ReceiveLinesProps) {
  const { t } = useTranslation("finance");
  const { decisions, onQuantity, onDecision } = props;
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
            <span className="max-sm:sr-only">
              {t("purchaseOrders.detail.receiveDialog.takeRest")}
            </span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {openLines(props).map(({ item, remaining, excess }) => (
          <Fragment key={item.id}>
            <TableRow>
              <TableCell>
                <ReceiveLineInfo
                  item={item}
                  quantity={props.quantities[item.id]}
                  warehouseName={props.warehouseName}
                  needsWarehouse={props.needsWarehouse}
                />
              </TableCell>
              <TableCell className="text-right">
                {formatQuantity(remaining)}
              </TableCell>
              <TableCell>
                <ReceiveLineInputs
                  item={item}
                  text={props.texts[item.id]}
                  onQuantity={onQuantity}
                />
              </TableCell>
              <TableCell>
                <ReceivePriceInput
                  item={item}
                  text={props.prices[item.id]}
                  onChange={props.onPrice}
                />
              </TableCell>
              <TableCell>
                <TakeRestButton
                  remaining={remaining}
                  itemId={item.id}
                  onQuantity={onQuantity}
                />
              </TableCell>
            </TableRow>
            {excess > 0 && (
              <TableRow>
                <TableCell colSpan={5}>
                  <OverDeliveryChoice
                    itemId={item.id}
                    excess={excess}
                    value={decisions[item.id]}
                    onChange={onDecision}
                  />
                </TableCell>
              </TableRow>
            )}
          </Fragment>
        ))}
      </TableBody>
    </Table>
  );
}

/** Phone layout: one card per line, so nothing is clipped at 375 px. */
function ReceiveLineCards(props: ReceiveLinesProps) {
  const { t } = useTranslation("finance");
  const { decisions, onQuantity, onDecision } = props;
  return (
    <ul data-testid="receive-line-cards" className="divide-y rounded-md border">
      {openLines(props).map(({ item, remaining, excess }) => (
        <li key={item.id} className="space-y-2 p-3">
          <ReceiveLineInfo
            item={item}
            quantity={props.quantities[item.id]}
            warehouseName={props.warehouseName}
            needsWarehouse={props.needsWarehouse}
          />
          <div className="text-sm text-muted-foreground">
            {t("columns.remaining")}:{" "}
            <span className="font-medium text-foreground">
              {formatQuantity(remaining)}
            </span>
          </div>
          <div className="grid grid-cols-[1fr_auto] items-center gap-2">
            <ReceiveLineInputs
              item={item}
              text={props.texts[item.id]}
              onQuantity={onQuantity}
            />
            <TakeRestButton
              remaining={remaining}
              itemId={item.id}
              onQuantity={onQuantity}
            />
          </div>
          <div className="grid grid-cols-[auto_1fr] items-center gap-2 text-sm text-muted-foreground">
            <span aria-hidden="true">
              {t("purchaseOrders.detail.receiveDialog.price")}
            </span>
            <ReceivePriceInput
              item={item}
              text={props.prices[item.id]}
              onChange={props.onPrice}
            />
          </div>
          {excess > 0 && (
            <OverDeliveryChoice
              itemId={item.id}
              excess={excess}
              value={decisions[item.id]}
              onChange={onDecision}
            />
          )}
        </li>
      ))}
    </ul>
  );
}

export function ReceiveLines(props: ReceiveLinesProps) {
  const isPhone = useIsBelowWidth(PHONE_BREAKPOINT);
  return isPhone ? (
    <ReceiveLineCards {...props} />
  ) : (
    <ReceiveLineTable {...props} />
  );
}
