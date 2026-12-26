import { calendarDateInTimeZone } from '../../../sales/helpers/invoice-number.helpers.js';
import { buildExportInstantFilter } from '../accounting-export-period.js';
import type { NotExportedItem } from './not-exported-kinds.js';
import type { NotExportedScope } from './not-exported-scope.js';

/** Finished work the dealership pays itself. ACP holds no value for it yet (AUT-4379). */
export async function loadInternalWorkItems({
  prisma,
  tenantId,
  siteIds,
  dateFrom,
  dateTo,
}: NotExportedScope): Promise<NotExportedItem[]> {
  const tasks = await prisma.workshopTask.findMany({
    where: {
      tenant_id: tenantId,
      cost_bearer: 'INTERNAL',
      status: 'DONE',
      status_changed_at: buildExportInstantFilter(dateFrom, dateTo),
      workshop_order: {
        site_id: { in: siteIds },
        // Stock preparation is exported as preparation cost of the car.
        purpose: 'CUSTOMER_REPAIR',
        status: { not: 'CANCELLED' },
      },
    },
    select: {
      id: true,
      title: true,
      status_changed_at: true,
      workshop_order: {
        select: { id: true, order_number: true, site_id: true },
      },
    },
    orderBy: [{ status_changed_at: 'asc' }, { id: 'asc' }],
  });
  return tasks.map((task) => ({
    id: task.id,
    kind: 'INTERNAL_WORK',
    date: calendarDateInTimeZone(task.status_changed_at),
    siteId: task.workshop_order.site_id,
    reference: `${task.workshop_order.order_number} ${task.title}`,
    party: null,
    quantity: null,
    amount: null,
    discount: null,
    href: `/workshop/orders/${task.workshop_order.id}`,
  }));
}
