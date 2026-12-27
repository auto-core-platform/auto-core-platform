import { UnprocessableEntityException } from '@nestjs/common';
import { LegalEntityCountry, Prisma, type LegalEntity } from '@prisma/client';

/** Gross totals up to which an invoice may name no recipient (§ 11 Abs 6 UStG, § 33 UStDV). */
export const STATUTORY_SMALL_AMOUNT_LIMITS: Record<LegalEntityCountry, string> =
  { AT: '400.00', DE: '250.00' };

export const WALK_IN_LIMIT_EXCEEDED_CODE = 'WALK_IN_LIMIT_EXCEEDED';

export type SmallAmountSeller = Pick<
  LegalEntity,
  'country_iso' | 'small_amount_invoice_limit'
>;

/** The business may lower the statutory limit, never raise it. */
export function smallAmountLimit(seller: SmallAmountSeller): Prisma.Decimal {
  const statutory = new Prisma.Decimal(
    STATUTORY_SMALL_AMOUNT_LIMITS[seller.country_iso],
  );
  const own = seller.small_amount_invoice_limit;
  return own && own.lessThan(statutory) ? own : statutory;
}

/** A sale without customer data ends at the limit: above it name and address are mandatory. */
export function assertWithinSmallAmountLimit(
  seller: SmallAmountSeller,
  totalGross: Prisma.Decimal.Value,
): void {
  const limit = smallAmountLimit(seller);
  if (!new Prisma.Decimal(totalGross).greaterThan(limit)) return;
  throw new UnprocessableEntityException({
    code: WALK_IN_LIMIT_EXCEEDED_CODE,
    message: `A sale without customer data is limited to ${limit.toFixed(2)} gross; choose a customer with name and address.`,
    params: { limit: limit.toFixed(2), currency: 'EUR' },
  });
}
