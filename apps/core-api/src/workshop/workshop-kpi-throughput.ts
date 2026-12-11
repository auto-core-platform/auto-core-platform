import { InvoiceStatus, Prisma, WorkshopOrderStatus } from '@prisma/client';
import {
  localDateForInstant,
  localDateStartUtc,
  reportPeriodKey,
} from './workshop-kpi-reports.math.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type {
  WorkshopKpiLongestOrderDto,
  WorkshopKpiReportQueryDto,
  WorkshopKpiThroughputDto,
  WorkshopKpiThroughputPeriodDto,
} from './dto/workshop-kpi-reports.dto.js';

const LONGEST_ORDER_LIMIT = 5;
const MS_PER_HOUR = 3_600_000;
const FINAL_INVOICE_STATUSES = [
  InvoiceStatus.FINALIZED,
  InvoiceStatus.ISSUED,
  InvoiceStatus.PAID,
];

/**
 * Orders have no status history. "Ready" is derived as the last finished
 * labor entry of the order, "intake" as the completed check-in (fallback:
 * order creation) and "invoiced" as the first final invoice date.
 */
function throughputOrderSelect(tenantId: string) {
  return {
    id: true,
    order_number: true,
    createdAt: true,
    check_in: { select: { completed_at: true } },
    vehicle: { select: { plate: true, make: true, model: true } },
    tasks: {
      where: { tenant_id: tenantId },
      select: {
        labor_entries: {
          where: { tenant_id: tenantId, ended_at: { not: null } },
          select: { ended_at: true },
        },
      },
    },
    invoices: {
      where: { tenant_id: tenantId, status: { in: FINAL_INVOICE_STATUSES } },
      select: { date: true },
      orderBy: { date: 'asc' },
      take: 1,
    },
  } satisfies Prisma.WorkshopOrderSelect;
}

function throughputOrderWhere(
  tenantId: string,
  siteId: string,
  rangeStart: Date,
  rangeEnd: Date,
): Prisma.WorkshopOrderWhereInput {
  return {
    tenant_id: tenantId,
    site_id: siteId,
    status: {
      in: [WorkshopOrderStatus.COMPLETED, WorkshopOrderStatus.INVOICED],
    },
    tasks: {
      some: {
        tenant_id: tenantId,
        labor_entries: {
          some: {
            tenant_id: tenantId,
            ended_at: { gte: rangeStart, lt: rangeEnd },
          },
        },
      },
    },
  };
}

type ThroughputOrder = Prisma.WorkshopOrderGetPayload<{
  select: ReturnType<typeof throughputOrderSelect>;
}>;

type Measured = {
  order: ThroughputOrder;
  intakeAt: Date;
  completedAt: Date;
  invoicedAt: Date | null;
  leadHours: number;
};

function hoursBetween(from: Date, to: Date): number {
  return Math.max(0, (to.getTime() - from.getTime()) / MS_PER_HOUR);
}

function lastLaborEnd(order: ThroughputOrder): Date | null {
  let last: Date | null = null;
  for (const task of order.tasks) {
    for (const entry of task.labor_entries) {
      if (entry.ended_at && (!last || entry.ended_at > last)) {
        last = entry.ended_at;
      }
    }
  }
  return last;
}

function measure(
  order: ThroughputOrder,
  rangeStart: Date,
  rangeEnd: Date,
): Measured | null {
  const completedAt = lastLaborEnd(order);
  if (!completedAt || completedAt < rangeStart || completedAt >= rangeEnd) {
    return null;
  }
  const intakeAt = order.check_in?.completed_at ?? order.createdAt;
  return {
    order,
    intakeAt,
    completedAt,
    invoicedAt: order.invoices[0]?.date ?? null,
    leadHours: hoursBetween(intakeAt, completedAt),
  };
}

function averageHours(values: number[]): string | null {
  if (values.length === 0) return null;
  const sum = values.reduce((total, value) => total + value, 0);
  return (sum / values.length).toFixed(2);
}

function periodRow(
  period: string,
  items: Measured[],
): WorkshopKpiThroughputPeriodDto {
  return {
    period,
    completed_orders: items.length,
    avg_lead_time_hours: averageHours(items.map((item) => item.leadHours)),
    avg_ready_to_invoice_hours: averageHours(
      items.flatMap((item) =>
        item.invoicedAt
          ? [hoursBetween(item.completedAt, item.invoicedAt)]
          : [],
      ),
    ),
  };
}

function vehicleLabel(order: ThroughputOrder): string {
  const name = `${order.vehicle.make} ${order.vehicle.model}`.trim();
  return order.vehicle.plate ? `${order.vehicle.plate} · ${name}` : name;
}

function longestRow(item: Measured): WorkshopKpiLongestOrderDto {
  return {
    workshop_order_id: item.order.id,
    order_number: item.order.order_number,
    vehicle_label: vehicleLabel(item.order),
    intake_at: item.intakeAt.toISOString(),
    completed_at: item.completedAt.toISOString(),
    lead_time_hours: item.leadHours.toFixed(2),
  };
}

export function buildThroughput(
  orders: ThroughputOrder[],
  options: {
    groupBy: 'mechanic' | 'week' | 'month';
    timezone: string;
    rangeLabel: string;
    rangeStart: Date;
    rangeEnd: Date;
  },
): WorkshopKpiThroughputDto {
  const measured = orders.flatMap((order) => {
    const item = measure(order, options.rangeStart, options.rangeEnd);
    return item ? [item] : [];
  });
  const groups = new Map<string, Measured[]>();
  for (const item of measured) {
    const key =
      options.groupBy === 'mechanic'
        ? options.rangeLabel
        : reportPeriodKey(
            localDateForInstant(item.completedAt, options.timezone),
            options.groupBy,
          );
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const periods = [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, items]) => periodRow(key, items));
  return {
    periods,
    totals: periodRow(options.rangeLabel, measured),
    longest_orders: [...measured]
      .sort(
        (a, b) =>
          b.leadHours - a.leadHours ||
          a.order.order_number.localeCompare(b.order.order_number),
      )
      .slice(0, LONGEST_ORDER_LIMIT)
      .map(longestRow),
  };
}

export async function loadThroughput(
  prisma: PrismaService,
  tenantId: string,
  query: WorkshopKpiReportQueryDto,
  site: { timezone: string },
): Promise<WorkshopKpiThroughputDto> {
  const rangeStart = localDateStartUtc(query.from, site.timezone);
  const dayAfterTo = new Date(`${query.to}T00:00:00.000Z`);
  dayAfterTo.setUTCDate(dayAfterTo.getUTCDate() + 1);
  const rangeEnd = localDateStartUtc(
    dayAfterTo.toISOString().slice(0, 10),
    site.timezone,
  );
  const orders = await prisma.workshopOrder.findMany({
    where: {
      ...throughputOrderWhere(tenantId, query.siteId, rangeStart, rangeEnd),
      tenant_id: tenantId,
      site_id: query.siteId,
    },
    select: throughputOrderSelect(tenantId),
  });
  return buildThroughput(orders, {
    groupBy: query.groupBy,
    timezone: site.timezone,
    rangeLabel: `${query.from}–${query.to}`,
    rangeStart,
    rangeEnd,
  });
}
