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
          | (DifferenceOrderItem & { purchase_invoice_lines?: unknown })
          | null;
      }
  >;
};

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
  const { vendorCreditNotes: _vendorCreditNotes, lines, ...rest } = invoice;
  return {
    ...rest,
    lines: lines.map((line) => {
      const { purchase_order_item: item, ...own } = line;
      const { purchase_invoice_lines: _billed, ...orderItem } = item ?? {};
      return {
        ...own,
        purchase_order_item: item ? orderItem : item,
        missing_quantity: missingQuantity(line).toString(),
      };
    }),
    differences: draftDifferences(invoice),
    expected_credit_total: expectedCredit(invoice).toFixed(2),
    expected_credit_open: openExpectedCredit(invoice).toFixed(2),
  };
}
