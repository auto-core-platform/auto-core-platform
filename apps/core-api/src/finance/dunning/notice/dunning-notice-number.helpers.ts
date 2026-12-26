import type { Prisma } from '@prisma/client';
import { formatInvoiceNumber } from '../../../sales/helpers/invoice-number.helpers.js';

export const DUNNING_NOTICE_PREFIX = 'MA-{YYYY}-';

/**
 * Next `MA-{YYYY}-NNNN` of the tenant; `noticeDay` is the Vienna calendar day, so the series restarts with the
 * Vienna year. The upsert takes the row lock of the counter.
 */
export async function generateDunningNoticeNumber(
  tx: Prisma.TransactionClient,
  tenantId: string,
  noticeDay: string,
): Promise<string> {
  const year = Number(noticeDay.slice(0, 4));
  const sequence = await tx.dunningNoticeSequence.upsert({
    where: { tenant_id_year: { tenant_id: tenantId, year } },
    update: { current: { increment: 1 } },
    create: { tenant_id: tenantId, year, current: 1 },
  });
  return formatInvoiceNumber(DUNNING_NOTICE_PREFIX, year, sequence.current);
}
