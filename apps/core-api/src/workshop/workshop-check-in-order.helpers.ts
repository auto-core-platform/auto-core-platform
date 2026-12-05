import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { WorkshopOrderStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  CHECK_IN_ALLOWED_ORDER_STATUSES,
  CHECK_IN_ERROR_CODES,
} from './workshop-check-in.rules.js';

type OrderReader = Pick<PrismaService, 'workshopOrder'>;

export function assertCheckInOrderStatusAllowed(
  status: WorkshopOrderStatus,
): void {
  if (!CHECK_IN_ALLOWED_ORDER_STATUSES.has(status)) {
    throw new UnprocessableEntityException({
      code: CHECK_IN_ERROR_CODES.CHECK_IN_ORDER_STATUS,
      message:
        'Check-in is only available while the order is in intake or in progress.',
      order_status: status,
    });
  }
}

export async function assertOrderInSite(
  db: OrderReader,
  tenantId: string,
  siteId: string,
  orderId: string,
): Promise<void> {
  const order = await db.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: { id: true },
  });
  if (!order) {
    throw new NotFoundException('Workshop order not found');
  }
}

export async function findMutableOrder(
  db: OrderReader,
  tenantId: string,
  siteId: string,
  orderId: string,
) {
  const order = await db.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: { id: true, status: true, odometer: true, fuel_level: true },
  });
  if (!order) {
    throw new NotFoundException('Workshop order not found');
  }
  assertCheckInOrderStatusAllowed(order.status);
  return order;
}
