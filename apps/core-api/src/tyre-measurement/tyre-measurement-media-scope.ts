import type { Prisma } from '@prisma/client';
import { WorkshopMediaPurpose } from '@prisma/client';

export const ORDER_TYRE_MEDIA_LIMIT = 100;

export function orderTyreMediaScope(
  tenantId: string,
  orderId: string,
): Prisma.WorkshopMediaWhereInput {
  return {
    OR: [
      {
        purpose: WorkshopMediaPurpose.GENERAL,
        check_in_id: null,
        workshop_task_id: null,
        storage_key: {
          startsWith: `tenants/${tenantId}/orders/${orderId}/tyre-measurements/`,
        },
      },
      {
        purpose: WorkshopMediaPurpose.CHECK_IN,
        tyre_wheel_readings: {
          some: {
            tenant_id: tenantId,
            measurement: {
              tenant_id: tenantId,
              workshop_order_id: orderId,
            },
          },
        },
      },
    ],
  };
}
