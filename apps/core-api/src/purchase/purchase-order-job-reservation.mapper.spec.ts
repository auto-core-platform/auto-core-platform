import { describe, expect, it } from 'vitest';
import { PartsReservationStatus, Prisma } from '@prisma/client';
import {
  toJobReservation,
  withJobReservations,
} from './purchase-order-job-reservation.mapper.js';

const scheduledStartAt = new Date('2026-12-09T08:00:00.000Z');

function reservationRow(
  tote: { id: string; code: string; name: string } | null,
) {
  return {
    status: PartsReservationStatus.ORDERED,
    quantity: new Prisma.Decimal(4),
    quantity_received: new Prisma.Decimal(1),
    workshop_task_line_item: {
      workshop_task: {
        workshop_order: {
          id: 'wo-1',
          order_number: 'WO-2026-0003',
          scheduled_start_at: scheduledStartAt,
          staging_location_id: tote?.id ?? null,
          stagingLocation: tote,
          vehicle: { plate: 'W-7741UA' },
        },
      },
    },
  };
}

describe('purchase-order-job-reservation.mapper', () => {
  it('maps the reserved job with plate, date and tote', () => {
    expect(
      toJobReservation(
        reservationRow({ id: 'tote-1', code: 'TOTE-003', name: 'Kiste 3' }),
      ),
    ).toEqual({
      status: PartsReservationStatus.ORDERED,
      outstandingQuantity: 3,
      workshopOrderId: 'wo-1',
      workshopOrderNumber: 'WO-2026-0003',
      plate: 'W-7741UA',
      scheduledStartAt,
      toteId: 'tote-1',
      toteCode: 'TOTE-003',
    });
  });

  it('returns null tote fields when the job has no staging tote', () => {
    expect(toJobReservation(reservationRow(null))).toMatchObject({
      toteId: null,
      toteCode: null,
    });
  });

  it('returns null for plain stock items', () => {
    expect(toJobReservation(null)).toBeNull();
    expect(toJobReservation(undefined)).toBeNull();
  });

  it('replaces the raw reservation on every item with job_reservation', () => {
    const items: Array<{
      id: string;
      parts_reservation: ReturnType<typeof reservationRow> | null;
    }> = [
      { id: 'i1', parts_reservation: reservationRow(null) },
      { id: 'i2', parts_reservation: null },
    ];
    const result = withJobReservations({ id: 'po-1', items });
    expect(result.items[0]).not.toHaveProperty('parts_reservation');
    expect(result.items[0]?.job_reservation?.workshopOrderNumber).toBe(
      'WO-2026-0003',
    );
    expect(result.items[1]?.job_reservation).toBeNull();
  });
});
