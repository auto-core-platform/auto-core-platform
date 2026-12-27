import { ConflictException } from '@nestjs/common';
import {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
} from '@prisma/client';
import { determineReceivedReservationStatus } from './purchase-receipt.helpers.js';

import Decimal = Prisma.Decimal;

/** The order slice of a job reservation, as read before it is changed. */
export interface JobSlice {
  id: string;
  quantity: Prisma.Decimal;
  quantity_received: Prisma.Decimal;
  workshop_task_line_item: { id: string };
}

/** Takes `quantity` off what the order slice asks for; a slice with nothing left is closed. */
export async function shrinkJobSlice(
  tx: Prisma.TransactionClient,
  tenantId: string,
  slice: JobSlice,
  quantity: Prisma.Decimal,
): Promise<void> {
  const remaining = new Decimal(slice.quantity).sub(quantity);
  const received = new Decimal(slice.quantity_received);
  const shrunk = await tx.partsReservation.updateMany({
    where: {
      tenant_id: tenantId,
      id: slice.id,
      status: {
        in: [PartsReservationStatus.OPEN, PartsReservationStatus.ORDERED],
      },
      detached_at: null,
      quantity_received: received,
    },
    data: remaining.lte(0)
      ? {
          quantity: new Decimal(0),
          status: PartsReservationStatus.CANCELLED,
          detached_at: new Date(),
        }
      : {
          quantity: remaining,
          status: determineReceivedReservationStatus(remaining, received),
        },
  });
  if (shrunk.count !== 1) {
    throw new ConflictException(
      `Parts reservation ${slice.id} changed during receipt. Please refresh and try again.`,
    );
  }
}

/** Moves `quantity` of the order slice to a slice held for the job in a storage bin (AUT-2759). */
export async function splitJobSliceToStock(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    reservation: JobSlice;
    quantity: Prisma.Decimal;
    locationId: string;
  },
): Promise<{ id: string }> {
  const { tenantId, reservation, quantity, locationId } = params;
  await shrinkJobSlice(tx, tenantId, reservation, quantity);
  return tx.partsReservation.create({
    data: {
      tenant_id: tenantId,
      workshop_task_line_item_id: reservation.workshop_task_line_item.id,
      quantity,
      kind: PartsReservationKind.ON_HAND,
      status: PartsReservationStatus.OPEN,
      location_id: locationId,
    },
    select: { id: true },
  });
}
