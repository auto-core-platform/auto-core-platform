import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  calendarYearInTimeZone,
  resolvePrefixYear,
} from '../sales/helpers/invoice-number.helpers.js';

/**
 * Next workshop order number of the tenant (AUT-3472). The stored prefix keeps `{YYYY}`; the
 * counter restarts at 1 when the calendar year changes. A prefix without `{YYYY}` keeps one
 * continuous series and never resets the counter. The reset is one conditional update, so concurrent
 * allocations queue on the settings row lock and never hand out the same number twice.
 */
export async function generateNextWorkshopOrderNumber(
  db: PrismaService | Prisma.TransactionClient,
  tenantId: string,
): Promise<string> {
  const year = calendarYearInTimeZone(new Date());

  await db.financeSettings.upsert({
    where: { tenant_id: tenantId },
    update: {},
    create: {
      tenant_id: tenantId,
      fiscal_year_start_month: 1,
      lock_date: null,
      next_invoice_number: 1,
      invoice_prefix: 'RE-{YYYY}-',
      next_sales_order_number: 1001,
      sales_order_prefix: 'SO-{YYYY}-',
      next_workshop_order_number: 1,
      workshop_order_prefix: 'WO-{YYYY}-',
      workshop_order_sequence_year: year,
    },
  });

  const stored = await db.financeSettings.findFirst({
    where: { tenant_id: tenantId },
    select: { workshop_order_prefix: true },
  });
  let prefix = stored?.workshop_order_prefix ?? '';
  // Legacy form WO-<year>-: the pre-AUT-3472 revision rewrites it on every allocation, also during
  // a release after the migration ran. Heal it like the migration does (counter keeps its year).
  const legacyYear = /^WO-(\d{4})-$/.exec(prefix)?.[1];
  if (legacyYear) {
    await db.financeSettings.updateMany({
      where: { tenant_id: tenantId, workshop_order_prefix: prefix },
      data: {
        workshop_order_prefix: 'WO-{YYYY}-',
        workshop_order_sequence_year: Number(legacyYear),
      },
    });
    prefix = 'WO-{YYYY}-';
  }
  // Only a {YYYY} prefix restarts per year. Any other fixed prefix never resets the counter,
  // so a reset can never reissue a number.
  if (prefix.includes('{YYYY}')) {
    await db.financeSettings.updateMany({
      where: {
        tenant_id: tenantId,
        workshop_order_sequence_year: { not: year },
      },
      data: {
        next_workshop_order_number: 1,
        workshop_order_sequence_year: year,
      },
    });
  }

  const settings = await db.financeSettings.update({
    where: { tenant_id: tenantId },
    data: { next_workshop_order_number: { increment: 1 } },
    select: {
      next_workshop_order_number: true,
      workshop_order_prefix: true,
    },
  });

  const paddedSequence = String(
    settings.next_workshop_order_number - 1,
  ).padStart(4, '0');
  return `${resolvePrefixYear(settings.workshop_order_prefix, year)}${paddedSequence}`;
}
