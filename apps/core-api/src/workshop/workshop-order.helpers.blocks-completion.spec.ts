import { describe, expect, it } from 'vitest';
import {
  PartsReservationStatus,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { isTaskBlockedByParts } from '../parts-requisition/parts-requisition.helpers.js';
import { normalizeWorkshopOrder } from './workshop-order.helpers.js';

const reservation = (
  staged: number,
  status = PartsReservationStatus.FULFILLED,
) => ({
  workshop_task_line_item_id: 'li-1',
  status,
  quantity: new Prisma.Decimal(2),
  quantity_consumed: new Prisma.Decimal(0),
  quantity_returned: new Prisma.Decimal(0),
  quantity_staged: new Prisma.Decimal(staged),
});

function orderWith(line: Record<string, unknown>) {
  return {
    invoices: [],
    loaner_bookings: [],
    online_booking_request: null,
    tasks: [
      {
        id: 't1',
        status: 'IN_PROGRESS',
        line_items_version: 1,
        line_items: [
          {
            id: 'li-1',
            type: WorkshopLineItemType.PART,
            item_no: 'BP-1014-ZF',
            description: 'Bremsbelag',
            quantity: new Prisma.Decimal(2),
            unit_price: new Prisma.Decimal(10),
            ...line,
          },
        ],
      },
    ],
  } as never;
}

describe('normalizeWorkshopOrder blocksCompletion (dialog = server predicate)', () => {
  const cases: Array<
    [string, WorkshopPartLineExecutionStatus, string | null, number, boolean]
  > = [
    [
      'picked but not issued (STAGED)',
      WorkshopPartLineExecutionStatus.STAGED,
      'cat-1',
      2,
      true,
    ],
    [
      'waiting for picking',
      WorkshopPartLineExecutionStatus.PENDING_PICK,
      'cat-1',
      0,
      true,
    ],
    [
      'open free-text request',
      WorkshopPartLineExecutionStatus.REQUESTED,
      null,
      0,
      true,
    ],
    ['issued', WorkshopPartLineExecutionStatus.CONSUMED, 'cat-1', 0, false],
    [
      'cancelled request',
      WorkshopPartLineExecutionStatus.CANCELLED,
      null,
      0,
      false,
    ],
  ];

  it.each(cases)('%s', (_name, status, catalogItemId, staged, blocks) => {
    const reservations = staged > 0 ? [reservation(staged)] : [];
    const normalized = normalizeWorkshopOrder(
      orderWith({
        part_execution_status: status,
        catalog_item_id: catalogItemId,
        parts_reservations: reservations,
      }),
    );
    const line = normalized.tasks[0].lineItems[0];
    expect(line.blocksCompletion).toBe(blocks);
    // The flag is the server gate's own answer, never a second rule.
    expect(
      isTaskBlockedByParts({
        lines: [
          { catalog_item_id: catalogItemId, part_execution_status: status },
        ],
        reservations,
      }),
    ).toBe(blocks);
  });

  it('omits the flag where reservations were not loaded (list views)', () => {
    const normalized = normalizeWorkshopOrder(
      orderWith({
        part_execution_status: WorkshopPartLineExecutionStatus.STAGED,
        catalog_item_id: 'cat-1',
      }),
    );
    expect(normalized.tasks[0].lineItems[0]).not.toHaveProperty(
      'blocksCompletion',
    );
  });
});

describe('normalizeWorkshopOrder loaner car (AUT-3996)', () => {
  const normalize = (vehicle: object) =>
    normalizeWorkshopOrder({
      loaner_bookings: [],
      tasks: [],
      vehicle,
    } as never);

  it('names the loaner-fleet entry of the car and keeps the relation out of the vehicle', () => {
    const order = normalize({ id: 'v1', loaner_fleet_entry: { id: 'l1' } });
    expect(order).toMatchObject({ loanerVehicleId: 'l1' });
    expect(order.vehicle).not.toHaveProperty('loaner_fleet_entry');
    expect(normalize({ id: 'v2', loaner_fleet_entry: null })).not.toHaveProperty(
      'loanerVehicleId',
    );
  });
});
