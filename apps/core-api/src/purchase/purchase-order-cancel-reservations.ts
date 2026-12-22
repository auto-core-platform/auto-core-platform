import { ConflictException } from '@nestjs/common';
import { PartsReservationStatus, Prisma } from '@prisma/client';
import { lockPartsReservations } from './purchase-lock.helpers.js';
import { cancelLinkedOpenReservations } from './purchase-order-mutation.helpers.js';

type CancelledOrderSlice = {
  id: string;
  status: PartsReservationStatus;
  quantity: Prisma.Decimal;
  quantity_received: Prisma.Decimal;
  quantity_consumed: Prisma.Decimal;
  quantity_staged: Prisma.Decimal;
  quantity_returned: Prisma.Decimal;
};

/** What the job keeps of a slice: the delivered quantity, never less than what is already staged or booked. */
function keptQuantity(slice: CancelledOrderSlice): Prisma.Decimal {
  return Prisma.Decimal.max(
    slice.quantity_received,
    slice.quantity_consumed
      .add(slice.quantity_returned)
      .add(slice.quantity_staged),
  );
}

/** A slice shrunk to its delivery waits for nothing: in the tote, used up or given back. */
function keptStatus(slice: CancelledOrderSlice): PartsReservationStatus {
  if (slice.quantity_staged.gt(0)) return PartsReservationStatus.STAGED;
  if (slice.quantity_consumed.gt(0)) return PartsReservationStatus.FULFILLED;
  return slice.quantity_returned.gt(0)
    ? PartsReservationStatus.CANCELLED
    : PartsReservationStatus.STAGED;
}

/**
 * Releases what a cancelled purchase order will no longer deliver (AUT-3283): a slice without delivery is detached,
 * a partly delivered one shrinks to the delivery so the rest shows up in the parts demand again. Returns the slices
 * that changed.
 */
export async function releaseUndeliveredReservations<
  T extends CancelledOrderSlice,
>(tx: Prisma.TransactionClient, tenantId: string, slices: T[]): Promise<T[]> {
  const waiting = slices.filter(
    (slice) =>
      // STAGED: a part of the delivery was issued while the rest was still on order.
      (slice.status === PartsReservationStatus.OPEN ||
        slice.status === PartsReservationStatus.ORDERED ||
        slice.status === PartsReservationStatus.STAGED) &&
      keptQuantity(slice).lt(slice.quantity),
  );
  const undelivered = waiting.filter((slice) => keptQuantity(slice).eq(0));
  await cancelLinkedOpenReservations(
    tx,
    tenantId,
    undelivered.map((slice) => slice.id),
  );

  const partly = waiting.filter((slice) => keptQuantity(slice).gt(0));
  await lockPartsReservations(
    tx,
    tenantId,
    partly.map((slice) => slice.id),
  );
  for (const slice of partly) {
    const shrunk = await tx.partsReservation.updateMany({
      where: {
        tenant_id: tenantId,
        id: slice.id,
        status: slice.status,
        quantity_received: slice.quantity_received,
        quantity_consumed: slice.quantity_consumed,
        quantity_staged: slice.quantity_staged,
        quantity_returned: slice.quantity_returned,
      },
      data: { quantity: keptQuantity(slice), status: keptStatus(slice) },
    });
    if (shrunk.count !== 1) {
      throw new ConflictException(
        'A reservation slice changed while cancelling the purchase order. Please refresh and try again.',
      );
    }
  }
  return waiting;
}
