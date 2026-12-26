import { Prisma } from '@prisma/client';

import {
  expectedCredit,
  findBillDifferences,
  missingQuantity,
  openExpectedCredit,
  type DifferenceOrderItem,
} from './purchase-billed-goods.helpers.js';

type DetailInput = Omit<Parameters<typeof openExpectedCredit>[0], 'lines'> & {
  status: string;
  lines: Array<
    Parameters<typeof findBillDifferences>[0][number] &
      Parameters<typeof missingQuantity>[0] & {
        expected_credit?: Prisma.Decimal;
        purchase_order_item?:
          (DifferenceOrderItem & { purchase_invoice_lines?: unknown }) | null;
      }
  >;
};

function without<T extends object, K extends keyof T>(value: T, ...keys: K[]) {
  const copy = { ...value };
  for (const key of keys) delete copy[key];
  return copy as Omit<T, K>;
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
  return findBillDifferences(invoice.lines, items).map((difference) => ({
    purchaseOrderItemId: difference.purchaseOrderItemId,
    description: difference.description,
    shortageQuantity: difference.shortageQuantity.toString(),
    priceExcess: difference.priceExcess.toFixed(2),
    goodsCanFollow: difference.goodsCanFollow,
  }));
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
        missing_quantity: missingQuantity(line).toString(),
      };
    }),
    differences: draftDifferences(invoice),
    expected_credit_total: expectedCredit(invoice).toFixed(2),
    expected_credit_open: openExpectedCredit(invoice).toFixed(2),
  };
}
