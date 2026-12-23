import { Prisma } from '@prisma/client';
import { resolveDefaultVatRate } from '../config/default-vat-rate.js';
import type { ImportRowIssue } from './import.types.js';
import {
  OPEN_ORDER_ISSUES,
  type OpenOrderLineRow,
} from './open-workshop-order-import.types.js';

const { Decimal } = Prisma;
const FULL_SHARE = 10_000;
/** A folded discount may change a line by at most this much (EUR net). */
const MAX_ROUNDING_DIFFERENCE = '0.10';
/** Codes for the standard rate: VAT20, or with the country in front AT_VAT20. */
const PLAIN_RATE_CODE = /^(?:[A-Z]{2}_)?VAT(\d{1,2}(?:\.\d{1,2})?)$/;

const toCents = (value: Prisma.Decimal) =>
  value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/** Net amount of the whole original line after its own and its share of the order discount. */
export function wholeLineNet(row: OpenOrderLineRow): Prisma.Decimal {
  const factor = new Decimal(100).minus(row.discount_pct).div(100);
  return toCents(
    new Decimal(row.quantity).times(row.unit_price_net).times(factor),
  ).minus(row.allocated_order_discount_net);
}

type Share = Pick<OpenOrderLineRow, 'external_id' | 'allocation_basis_points'>;

/** Splits a net amount by basis points; left-over cents go to the largest remainders, ties by external id. */
export function allocateNet(
  net: Prisma.Decimal,
  shares: Share[],
): Map<string, Prisma.Decimal> {
  const cents = net.times(100);
  const parts = shares.map((share) => {
    const exact = cents.times(share.allocation_basis_points).div(FULL_SHARE);
    return { id: share.external_id, floor: exact.floor(), exact };
  });
  const left = parts.reduce((rest, part) => rest.minus(part.floor), cents);
  const byRemainder = [...parts].sort(
    (a, b) =>
      b.exact.minus(b.floor).comparedTo(a.exact.minus(a.floor)) ||
      (a.id < b.id ? -1 : 1),
  );
  return new Map(
    byRemainder.map((part, index) => [
      part.id,
      part.floor.plus(left.greaterThan(index) ? 1 : 0).div(100),
    ]),
  );
}

/** The rows of one original line must carry exactly the net amounts their prices, discounts and shares give. */
export function netIssue(
  row: OpenOrderLineRow,
  members: OpenOrderLineRow[],
): ImportRowIssue | null {
  const net = wholeLineNet(row);
  const expected = net.isNegative()
    ? null
    : allocateNet(net, members).get(row.external_id);
  if (expected?.equals(row.net_amount)) return null;
  return {
    code: OPEN_ORDER_ISSUES.LINE_NET_MISMATCH,
    message: 'net_amount does not follow from quantity, price and discounts',
    field: 'net_amount',
    params: {
      expected: expected?.toFixed(2) ?? '0.00',
      actual: row.net_amount,
    },
  };
}

/** Unit price in cents with the discounts in it, and how far the line total is off because of that. */
function foldDiscount(row: OpenOrderLineRow) {
  const net = wholeLineNet(row);
  const listNet = toCents(new Decimal(row.quantity).times(row.unit_price_net));
  const unitPrice = net.equals(listNet)
    ? new Decimal(row.unit_price_net)
    : toCents(net.div(row.quantity));
  const total = toCents(unitPrice.times(row.quantity));
  return { net, unitPrice, total, difference: total.minus(net) };
}

/** A discount that no unit price in cents can carry: the line would cost clearly more or less, or nothing. */
export function roundingIssue(row: OpenOrderLineRow): ImportRowIssue | null {
  const { net, total, difference } = foldDiscount(row);
  const vanishes = net.greaterThan(0) && total.isZero();
  if (!vanishes && difference.abs().lte(MAX_ROUNDING_DIFFERENCE)) return null;
  return {
    code: OPEN_ORDER_ISSUES.LINE_ROUNDING_TOO_LARGE,
    message: `With the discount in the unit price the line would be ${total.toFixed(2)} instead of ${net.toFixed(2)}`,
    field: 'unit_price_net',
    params: { expected: net.toFixed(2), actual: total.toFixed(2) },
  };
}

/**
 * ACP lines have no discount, so discounts go into the price per unit. When that price has more than two decimals
 * the line total can be some cents off; the difference is reported.
 */
export function discountedUnitPrice(row: OpenOrderLineRow): {
  unitPrice: string;
  warnings: ImportRowIssue[];
} {
  const { unitPrice, difference } = foldDiscount(row);
  return {
    unitPrice: unitPrice.toFixed(2),
    warnings: difference.isZero()
      ? []
      : [
          {
            code: OPEN_ORDER_ISSUES.LINE_ROUNDING,
            message: `Line total is ${difference.toFixed(2)} off after rounding the discounted unit price`,
            field: 'unit_price_net',
            params: { difference: difference.toFixed(2) },
          },
        ],
  };
}

/**
 * ACP bills workshop lines at the standard rate. Only a code that says nothing but this rate passes: another code can
 * end in the same digits and still be taxed differently, for example an exchange part.
 */
export function taxRateWarnings(vatCode: string | null): ImportRowIssue[] {
  const rate = PLAIN_RATE_CODE.exec(vatCode ?? '')?.[1];
  const standard = resolveDefaultVatRate(process.env.DEFAULT_VAT_RATE);
  return rate !== undefined && Number(rate) === Number(standard)
    ? []
    : [
        {
          code: OPEN_ORDER_ISSUES.LINE_TAX_RATE,
          message: `Tax code ${vatCode} is not the plain standard rate; ACP bills the line at ${standard} %`,
          field: 'vat_code',
          params: { taxCode: vatCode ?? '', standardRate: standard },
        },
      ];
}
