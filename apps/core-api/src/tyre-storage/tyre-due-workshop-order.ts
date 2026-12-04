import type { WorkshopOrderStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { calendarDateInTimeZone } from '../sales/helpers/invoice-number.helpers.js';
import type { TyreSetNextWorkshopOrderDto } from './dto/tyre-set.dto.js';

const OPEN_ORDER_STATUSES: WorkshopOrderStatus[] = [
  'SCHEDULED',
  'INTAKE',
  'IN_PROGRESS',
];

function wallClockAsUtcMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value);
  return Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
}

/** First instant of the calendar day containing `instant` in `timeZone`. */
export function startOfDayInTimeZone(instant: Date, timeZone: string): Date {
  const midnightUtc = Date.parse(
    `${calendarDateInTimeZone(instant, timeZone)}T00:00:00.000Z`,
  );
  let candidate = midnightUtc;
  for (let i = 0; i < 2; i += 1) {
    const offset = wallClockAsUtcMs(new Date(candidate), timeZone) - candidate;
    candidate = midnightUtc - offset;
  }
  return new Date(candidate);
}

/**
 * Earliest open scheduled order per vehicle (same tenant and site) starting
 * today or later, loaded with one batched query.
 */
export async function loadNextWorkshopOrders(
  prisma: Pick<PrismaService, 'workshopOrder'>,
  scope: { tenantId: string; siteId: string; notBefore: Date },
  vehicleIds: Array<string | null>,
): Promise<Map<string, TyreSetNextWorkshopOrderDto>> {
  const ids = [
    ...new Set(vehicleIds.filter((id): id is string => id !== null)),
  ];
  const byVehicle = new Map<string, TyreSetNextWorkshopOrderDto>();
  if (ids.length === 0) return byVehicle;

  const orders = await prisma.workshopOrder.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      vehicle_id: { in: ids },
      status: { in: OPEN_ORDER_STATUSES },
      scheduled_start_at: { gte: scope.notBefore },
    },
    select: {
      id: true,
      order_number: true,
      vehicle_id: true,
      scheduled_start_at: true,
    },
    orderBy: [{ scheduled_start_at: 'asc' }, { id: 'asc' }],
  });
  for (const order of orders) {
    if (!order.scheduled_start_at || byVehicle.has(order.vehicle_id)) continue;
    byVehicle.set(order.vehicle_id, {
      id: order.id,
      orderNumber: order.order_number,
      scheduledStartAt: order.scheduled_start_at.toISOString(),
    });
  }
  return byVehicle;
}
