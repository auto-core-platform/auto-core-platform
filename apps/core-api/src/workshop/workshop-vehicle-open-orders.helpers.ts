import { WorkshopOrderPurpose, WorkshopOrderStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LIVE_ORDER_STATUSES } from './workshop-intake-query.helpers.js';

const VEHICLE_OPEN_ORDERS_LIMIT = 20;

/**
 * AUT-4029: what the intake shows right after a vehicle is picked: its live orders and its completed, not yet
 * invoiced customer orders, at every site the caller may use.
 */
export async function findVehicleOpenOrders(
  prisma: PrismaService,
  scope: { tenantId: string; siteId: string; vehicleId: string },
  listAuthorizedSiteIds: () => Promise<string[]>,
) {
  const { tenantId, siteId, vehicleId } = scope;
  const siteIds = [...new Set([siteId, ...(await listAuthorizedSiteIds())])];
  const orders = await prisma.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: siteIds },
      vehicle_id: vehicleId,
      OR: [
        { status: { in: LIVE_ORDER_STATUSES } },
        {
          status: WorkshopOrderStatus.COMPLETED,
          purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
          invoices: { none: { fully_credited_at: null } },
        },
      ],
    },
    select: {
      id: true,
      order_number: true,
      status: true,
      site_id: true,
      site: { select: { name: true } },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: VEHICLE_OPEN_ORDERS_LIMIT,
  });
  return {
    orders: orders.map((order) => ({
      id: order.id,
      orderNumber: order.order_number,
      status: order.status,
      siteName: order.site?.name ?? '',
      activeSite: order.site_id === siteId,
    })),
  };
}
