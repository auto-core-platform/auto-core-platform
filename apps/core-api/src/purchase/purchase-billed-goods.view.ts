import { Prisma, type VehiclePurchase } from '@prisma/client';

import {
  expectedCredit,
  findBillDifferences,
  missingQuantity,
  openExpectedCredit,
  type DifferenceOrderItem,
} from './purchase-billed-goods.helpers.js';
import { vehicleLineDifference } from '../vehicle-stock/bills/vehicle-bill-line.js';

/** The car a bill line names (AUT-4881). */
export const LINE_VEHICLE_SELECT = {
  select: {
    id: true,
    purchase_number: true,
    make: true,
    model: true,
    purchase_price: true,
    tax_basis: true,
  },
} satisfies Prisma.PurchaseInvoiceLine$vehicle_purchaseArgs;

type LineVehicle = Pick<
  VehiclePurchase,
  keyof (typeof LINE_VEHICLE_SELECT)['select']
>;

type DetailInput = Omit<Parameters<typeof openExpectedCredit>[0], 'lines'> & {
  status: string;
  lines: Array<
    Parameters<typeof findBillDifferences>[0][number] &
      Parameters<typeof missingQuantity>[0] & {
        expected_credit?: Prisma.Decimal;
        purchase_order_item?: DifferenceOrderItem | null;
        line_total: Prisma.Decimal;
        vehicle_purchase_id?: string | null;
        vehicle_purchase?: LineVehicle | null;
      }
  >;
};

function without<T extends object, K extends keyof T>(value: T, ...keys: K[]) {
  const copy = { ...value };
  for (const key of keys) delete copy[key];
  return copy as Omit<T, K>;
}

/** AUT-4881: cars billed above the received price; a lower price needs no choice. */
function vehicleDifferences(lines: DetailInput['lines']) {
  return lines.flatMap((line) => {
    const purchase = line.vehicle_purchase;
    const net = purchase
      ? vehicleLineDifference(
          { ...line, vehicle_purchase_id: purchase.id },
          purchase,
        )?.net
      : undefined;
    if (!purchase || !net?.gt(0)) return [];
    return [
      {
        purchaseOrderItemId: null,
        vehiclePurchaseId: purchase.id,
        description: line.description,
        shortageQuantity: '0',
        priceExcess: net.toFixed(2),
        goodsCanFollow: false,
      },
    ];
  });
}

/** What a draft must still decide before posting. */
function draftDifferences(invoice: DetailInput) {
  if (invoice.status !== 'DRAFT') return [];
  const items = new Map(
    invoice.lines.flatMap((line) =>
      line.purchase_order_item
        ? [[line.purchase_order_item.id, line.purchase_order_item] as const]
        : [],
    ),
  );
  const goods = findBillDifferences(invoice.lines, items).map(
    (difference) => ({
      purchaseOrderItemId: difference.purchaseOrderItemId,
      vehiclePurchaseId: null,
      description: difference.description,
      shortageQuantity: difference.shortageQuantity.toString(),
      priceExcess: difference.priceExcess.toFixed(2),
      goodsCanFollow: difference.goodsCanFollow,
    }),
  );
  return [...goods, ...vehicleDifferences(invoice.lines)];
}

/** Detail view of a bill with its differences, the goods still missing and the credit still expected. */
export function toBilledGoodsDetail<T extends DetailInput>(invoice: T) {
  return {
    ...without(invoice, 'vendorCreditNotes', 'lines'),
    lines: invoice.lines.map((line) => {
      const item = line.purchase_order_item;
      return {
        ...line,
        purchase_order_item: item
          ? without(item, 'purchase_invoice_lines')
          : item,
        // The price is for the comparison only.
        vehicle_purchase: line.vehicle_purchase
          ? without(line.vehicle_purchase, 'purchase_price', 'tax_basis')
          : null,
        missing_quantity: missingQuantity(line).toString(),
      };
    }),
    differences: draftDifferences(invoice),
    expected_credit_total: expectedCredit(invoice).toFixed(2),
    expected_credit_open: openExpectedCredit(invoice).toFixed(2),
  };
}
