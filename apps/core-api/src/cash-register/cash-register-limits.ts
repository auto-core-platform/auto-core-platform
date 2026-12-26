import type { PrismaService } from '../prisma/prisma.service.js';
import type { CashLimitsDto } from './dto/cash-register.dto.js';

export const DEFAULT_CASH_LIMITS: Readonly<CashLimitsDto> = {
  smallExpense: 100,
  countDifference: 10,
};

/** The limits of a company; without a saved row the defaults apply. */
export async function loadCashLimits(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
): Promise<CashLimitsDto> {
  const row = await prisma.cashLimits.findFirst({
    where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
  });
  return row
    ? {
        smallExpense: row.small_expense.toNumber(),
        countDifference: row.count_difference.toNumber(),
      }
    : { ...DEFAULT_CASH_LIMITS };
}
