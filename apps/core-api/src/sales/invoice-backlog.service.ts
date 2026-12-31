import { Inject, Injectable } from '@nestjs/common';
import {
  Prisma,
  SalesOrderStatus,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  BillableOrdersResponseDto,
  UnbilledDeliveryGroupDto,
} from './dto/billable-orders-response.dto.js';
import {
  groupUnbilledDeliveries,
  UNBILLED_DELIVERY_SELECT,
} from './delivery/unbilled-deliveries.js';
import { orderPayerRecordOf } from '../invoices/payer/order-payer.js';

/** Rows shown in the preview; the totals always count every match. */
export const BILLABLE_ORDERS_PREVIEW_LIMIT = 50;

type CustomerName = {
  type: string;
  company_name: string | null;
  first_name: string;
  last_name: string;
};

export function billableCustomerName(customer: CustomerName | null): string {
  if (!customer) return '';
  if (customer.type === 'COMPANY' && customer.company_name) {
    return customer.company_name;
  }
  return `${customer.first_name} ${customer.last_name}`.trim();
}

const CUSTOMER_SELECT = {
  type: true,
  company_name: true,
  first_name: true,
  last_name: true,
} as const;

/**
 * "Abzurechnen": completed sales and workshop orders that have no invoice yet
 * (AUT-1594). Scoped to the tenant and the active site, the same site the
 * create-invoice endpoints use, so every listed order can be invoiced.
 * Deliveries that wait for the collective invoice cover every authorized site
 * (AUT-4530): it is made per company, not per site.
 */
@Injectable()
export class InvoiceBacklogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
  ) {}

  async findBillableOrders(): Promise<BillableOrdersResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();

    const salesWhere: Prisma.SalesOrderWhereInput = {
      tenant_id: tenantId,
      site_id: siteId,
      status: SalesOrderStatus.COMPLETED,
      invoice: { is: null },
    };
    const workshopWhere: Prisma.WorkshopOrderWhereInput = {
      tenant_id: tenantId,
      site_id: siteId,
      status: WorkshopOrderStatus.COMPLETED,
      purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
      invoices: { none: { fully_credited_at: null } },
    };

    const [salesTotal, workshopTotal, salesRows, workshopRows, unbilled] =
      await Promise.all([
        this.prisma.salesOrder.count({ where: salesWhere }),
        this.prisma.workshopOrder.count({ where: workshopWhere }),
        this.prisma.salesOrder.findMany({
          where: salesWhere,
          select: {
            id: true,
            order_number: true,
            updatedAt: true,
            bill_to_customer: { select: CUSTOMER_SELECT },
            customer: { select: CUSTOMER_SELECT },
          },
          orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
          take: BILLABLE_ORDERS_PREVIEW_LIMIT,
        }),
        this.prisma.workshopOrder.findMany({
          where: workshopWhere,
          select: {
            id: true,
            order_number: true,
            updatedAt: true,
            bill_to_customer: { select: CUSTOMER_SELECT },
            customer: { select: CUSTOMER_SELECT },
          },
          orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
          take: BILLABLE_ORDERS_PREVIEW_LIMIT,
        }),
        this.findUnbilledDeliveries(tenantId),
      ]);

    return {
      sales_order_total: salesTotal,
      workshop_order_total: workshopTotal,
      total: salesTotal + workshopTotal,
      sales_orders: salesRows.map((row) => ({
        id: row.id,
        order_number: row.order_number,
        customer_name: billableCustomerName(orderPayerRecordOf(row)),
        completed_at: row.updatedAt.toISOString(),
      })),
      workshop_orders: workshopRows.map((row) => ({
        id: row.id,
        order_number: row.order_number,
        customer_name: billableCustomerName(orderPayerRecordOf(row)),
        completed_at: row.updatedAt.toISOString(),
      })),
      unbilled_deliveries: unbilled,
      unbilled_delivery_total: unbilled.reduce(
        (sum, group) => sum + group.delivery_count,
        0,
      ),
    };
  }

  /** Unbilled = the order still has the state DELIVERED; flag and customer setting do not matter. */
  private async findUnbilledDeliveries(
    tenantId: string,
  ): Promise<UnbilledDeliveryGroupDto[]> {
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const deliveries = await this.prisma.salesDelivery.findMany({
      where: {
        tenant_id: tenantId,
        site_id: { in: siteIds },
        sales_order: { status: SalesOrderStatus.DELIVERED },
      },
      select: UNBILLED_DELIVERY_SELECT,
      orderBy: [{ delivery_date: 'asc' }, { delivery_number: 'asc' }],
    });
    return groupUnbilledDeliveries(deliveries, new Date()).map(
      ({ recipient, ...group }) => ({
        ...group,
        customer_name: billableCustomerName(recipient),
      }),
    );
  }
}
