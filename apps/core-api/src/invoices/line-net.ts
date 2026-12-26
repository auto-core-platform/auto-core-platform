import { DiscountType, Prisma } from '@prisma/client';
import { lineNetBeforeGlobalDiscount } from './invoice-snapshot-v2.js';

/** A document line as stored or as handed to the invoice: only what its net amount depends on. */
export type NetLine = {
  quantity: Prisma.Decimal.Value;
  unit_price?: Prisma.Decimal.Value | null;
  unitPrice?: Prisma.Decimal.Value | null;
  line_discount_type?: DiscountType | null;
  line_discount_value?: Prisma.Decimal.Value | null;
};

/** AUT-4354: net of a line after its own discount, the one function every workshop total uses. */
export function discountedLineNet(line: NetLine): Prisma.Decimal {
  return lineNetBeforeGlobalDiscount({
    quantity: new Prisma.Decimal(line.quantity),
    unitPrice: new Prisma.Decimal(line.unit_price ?? line.unitPrice ?? 0),
    lineDiscountType: line.line_discount_type ?? null,
    lineDiscountValue:
      line.line_discount_value == null
        ? null
        : new Prisma.Decimal(line.line_discount_value),
  });
}
