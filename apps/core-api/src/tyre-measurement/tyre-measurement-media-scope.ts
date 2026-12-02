import type { Prisma } from '@prisma/client';
import { WorkshopMediaPurpose } from '@prisma/client';

export const ORDER_TYRE_MEDIA_LIMIT = 100;

export function orderTyreMediaStorageKeyPrefix(
  tenantId: string,
  orderId: string,
): string {
  return `tenants/${tenantId}/orders/${orderId}/tyre-measurements/`;
}

type OrderTyreGeneralMediaRow = {
  purpose: WorkshopMediaPurpose;
  check_in_id: string | null;
  workshop_task_id: string | null;
  storage_key: string;
};

export function isOrderTyreGeneralMedia(
  row: OrderTyreGeneralMediaRow,
  tenantId: string,
  orderId: string,
): boolean {
  return (
    row.purpose === WorkshopMediaPurpose.GENERAL &&
    row.check_in_id === null &&
    row.workshop_task_id === null &&
    row.storage_key.startsWith(
      orderTyreMediaStorageKeyPrefix(tenantId, orderId),
    )
  );
}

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
          startsWith: orderTyreMediaStorageKeyPrefix(tenantId, orderId),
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
