import type { Prisma } from '@prisma/client';
import {
  calendarYearInTimeZone,
  resolvePrefixYear,
} from './invoice-number.helpers.js';

/** Takes the tenant's next sales order number; call it under the site lock. */
export async function allocateSalesOrderNumber(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<string> {
  await tx.financeSettings.upsert({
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
    },
  });

  const settings = await tx.financeSettings.update({
    where: { tenant_id: tenantId },
    data: { next_sales_order_number: { increment: 1 } },
  });
  return `${resolvePrefixYear(settings.sales_order_prefix, calendarYearInTimeZone(new Date()))}${String(settings.next_sales_order_number - 1).padStart(4, '0')}`;
}
