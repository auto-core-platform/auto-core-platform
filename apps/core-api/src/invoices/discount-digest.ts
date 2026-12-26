import { Prisma, type DiscountType } from '@prisma/client';

/**
 * AUT-4354: the part of a proposal's lines digest for a line discount, which changes the amount. A line without one
 * (or with 0 %) adds nothing, so its digest is the same as before discounts counted.
 */
export function discountDigestFields(line: {
  line_discount_type?: DiscountType | null;
  line_discount_value?: Prisma.Decimal | number | string | null;
}) {
  const value = new Prisma.Decimal(line.line_discount_value ?? 0);
  return line.line_discount_type && !value.isZero()
    ? {
        line_discount_type: line.line_discount_type,
        line_discount_value: value.toFixed(2),
      }
    : {};
}
