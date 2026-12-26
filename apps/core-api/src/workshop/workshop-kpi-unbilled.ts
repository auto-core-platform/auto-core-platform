import {
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
} from '@prisma/client';
import { laborLineHours } from '../common/labor/labor-line-hours.js';
import { discountedLineNet } from '../invoices/line-net.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type {
  WorkshopKpiReportQueryDto,
  WorkshopKpiUnbilledWorkDto,
} from './dto/workshop-kpi-reports.dto.js';

/**
 * AUT-1983: completed customer-repair orders of the site that have no invoice
 * yet, as of the end of the report range. Hours are the order's labor line
 * quantities; the value is the net estimate of all order lines (qty x unit price).
 */
export async function loadUnbilledWork(
  prisma: PrismaService,
  tenantId: string,
  query: WorkshopKpiReportQueryDto,
  rangeEnd: Date,
): Promise<WorkshopKpiUnbilledWorkDto> {
  const orders = await prisma.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      site_id: query.siteId,
      status: WorkshopOrderStatus.COMPLETED,
      purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
      invoices: { none: { tenant_id: tenantId, fully_credited_at: null } },
      updatedAt: { lt: rangeEnd },
    },
    select: {
      tasks: {
        where: { tenant_id: tenantId },
        select: {
          line_items: {
            where: {
              tenant_id: tenantId,
              // Cancelled part lines are not invoiced (invoice-creation.helpers).
              OR: [
                { part_execution_status: null },
                {
                  part_execution_status: {
                    not: WorkshopPartLineExecutionStatus.CANCELLED,
                  },
                },
              ],
            },
            select: {
              type: true,
              quantity: true,
              is_fixed_price: true,
              standard_aw: true,
              unit_price: true,
              line_discount_type: true,
              line_discount_value: true,
            },
          },
        },
      },
    },
  });

  let laborHours = new Prisma.Decimal(0);
  let estimatedNet = new Prisma.Decimal(0);
  for (const order of orders) {
    for (const task of order.tasks) {
      for (const line of task.line_items) {
        estimatedNet = estimatedNet.plus(discountedLineNet(line));
        if (line.type === WorkshopLineItemType.LABOR) {
          laborHours = laborHours.plus(laborLineHours(line));
        }
      }
    }
  }
  return {
    order_count: orders.length,
    labor_hours: laborHours.toFixed(2),
    estimated_net: estimatedNet.toFixed(2),
  };
}
