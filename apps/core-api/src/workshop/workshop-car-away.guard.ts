import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export const WORKSHOP_CAR_WITH_CUSTOMER = 'WORKSHOP_CAR_WITH_CUSTOMER';

export function carWithCustomerConflict(): ConflictException {
  return new ConflictException({
    code: WORKSHOP_CAR_WITH_CUSTOMER,
    message:
      'The car is with the customer. Record its arrival before completing the order.',
  });
}

type CarAwayOrderRef = { tenantId: string; siteId: string; orderId: string };

/** AUT-4621: an order cannot be completed while the customer has the car. */
export async function assertCarNotWithCustomer(
  tx: Prisma.TransactionClient,
  { tenantId, siteId, orderId }: CarAwayOrderRef,
): Promise<void> {
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: { car_with_customer_since: true },
  });
  if (order?.car_with_customer_since) throw carWithCustomerConflict();
}
