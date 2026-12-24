import { Prisma, type InvoiceWriteOffReason } from '@prisma/client';

export type WriteOffLimitSettings = {
  write_off_small_amount_limit: Prisma.Decimal;
  write_off_skonto_percent_limit: Prisma.Decimal;
};

/** Highest rest of one invoice that may be written off, per reason, in EUR. */
export function writeOffLimits(
  settings: WriteOffLimitSettings,
  invoiceGross: Prisma.Decimal,
): Record<InvoiceWriteOffReason, Prisma.Decimal> {
  return {
    SMALL_AMOUNT: settings.write_off_small_amount_limit,
    SKONTO: invoiceGross
      .mul(settings.write_off_skonto_percent_limit)
      .div(100)
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
  };
}

/** The tenant's limits as a per-invoice formatter for API responses. */
export async function loadWriteOffLimitFormatter(
  db: Pick<Prisma.TransactionClient, 'financeSettings'>,
  tenantId: string,
) {
  const settings = await db.financeSettings.findFirst({
    where: { tenant_id: tenantId },
    select: {
      write_off_small_amount_limit: true,
      write_off_skonto_percent_limit: true,
    },
  });
  return (invoiceGross: Prisma.Decimal) => {
    if (!settings) return undefined;
    const limits = writeOffLimits(settings, invoiceGross);
    return {
      smallAmount: limits.SMALL_AMOUNT.toFixed(2),
      skontoAmount: limits.SKONTO.toFixed(2),
    };
  };
}
