import { Prisma } from '@prisma/client';
import { convertGrossUnitPriceToNet } from '../../invoices/invoice-snapshot-v2.js';

/**
 * AUT-3985: the loaner cost includes VAT (AUT-3986), a sales order line stores only net. Gives the line
 * that still carries that price its gross price, so the invoice keeps the agreed amount to the cent.
 */
export function loanerFeeGrossUnitPrices(
  items: ReadonlyArray<{
    unit_price: Prisma.Decimal;
    tax_rate: Prisma.Decimal;
  }>,
  feeUnitPriceCents: number | null | undefined,
): Array<Prisma.Decimal | null> {
  if (feeUnitPriceCents == null) return items.map(() => null);
  const gross = new Prisma.Decimal(feeUnitPriceCents).div(100);
  const loanerLine = items.findIndex((item) =>
    convertGrossUnitPriceToNet(gross, item.tax_rate).equals(item.unit_price),
  );
  return items.map((_item, index) => (index === loanerLine ? gross : null));
}
