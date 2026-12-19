import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/** PP cap for document totals (estimate and invoice), AUT-2495. Inside the Decimal(10,2) `total_*` columns. */
export const MAX_ESTIMATE_TOTAL = new Prisma.Decimal('9999999.99');

export const ESTIMATE_TOTAL_TOO_LARGE = 'ESTIMATE_TOTAL_TOO_LARGE';

/** 422 `ESTIMATE_TOTAL_TOO_LARGE` when the document net or gross total is above the cap (estimate preview and send, invoice draft). */
export function assertDocumentTotalsWithinCap(totals: {
  total_net: Prisma.Decimal.Value;
  total_gross: Prisma.Decimal.Value;
}): void {
  const tooLarge = [totals.total_net, totals.total_gross].some((total) =>
    new Prisma.Decimal(total).greaterThan(MAX_ESTIMATE_TOTAL),
  );
  if (tooLarge) {
    throw new UnprocessableEntityException({
      code: ESTIMATE_TOTAL_TOO_LARGE,
      message: 'The estimate total exceeds the allowed maximum.',
    });
  }
}
