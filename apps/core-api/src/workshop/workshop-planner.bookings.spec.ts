import { describe, expect, it } from 'vitest';
import { WorkshopOrderStatus } from '@prisma/client';
import {
  buildPlannerBookings,
  buildUnassignedOrders,
  type PlannerBookableOrder,
} from './workshop-planner.bookings.js';

const todayWindow = {
  start: new Date('2026-08-21T05:30:00.000Z'),
  end: new Date('2026-08-21T15:00:00.000Z'),
};

function bookableOrder(
  overrides: Partial<PlannerBookableOrder> = {},
): PlannerBookableOrder {
  return {
    id: 'wo-1',
    order_number: 'WO-2026-0001',
    status: WorkshopOrderStatus.SCHEDULED,
    bay_id: 'bay-1',
    mechanic_id: null,
    mechanic: null,
    customer: null,
    vehicle: { id: 'v-1', make: 'VW', model: 'Golf', year: 2019, plate: 'W-1' },
    scheduled_start_at: new Date('2026-08-24T08:00:00.000Z'),
    scheduled_end_at: new Date('2026-08-24T09:00:00.000Z'),
    ...overrides,
  };
}

describe('workshop-planner.bookings', () => {
  it('maps the reported issue and omits it when blank', () => {
    const [withIssue] = buildPlannerBookings(
      [bookableOrder({ reported_issue: '  Bremsen quietschen ' })],
      null,
    );
    const [blank] = buildPlannerBookings(
      [bookableOrder({ reported_issue: '   ' })],
      null,
    );

    expect(withIssue.reportedIssue).toBe('Bremsen quietschen');
    expect(blank).not.toHaveProperty('reportedIssue');
  });

  it('passes the promised pickup on and omits it without one (AUT-4140)', () => {
    const [promised, open] = buildPlannerBookings(
      [
        bookableOrder({ pickup_promised_at: new Date('2026-08-21T14:00:00.000Z') }),
        bookableOrder({ id: 'order-2' }),
      ],
      todayWindow,
    );

    expect(promised?.pickupPromisedAt).toBe('2026-08-21T14:00:00.000Z');
    expect(open).not.toHaveProperty('pickupPromisedAt');
  });

  it('passes the promised pickup on for an order without a bay (AUT-4145)', () => {
    const [promised, open] = buildUnassignedOrders([
      bookableOrder({
        bay_id: null,
        pickup_promised_at: new Date('2026-08-24T15:30:00.000Z'),
      }),
      bookableOrder({ id: 'order-2', bay_id: null }),
    ]);

    expect(promised?.pickupPromisedAt).toBe('2026-08-24T15:30:00.000Z');
    expect(open).not.toHaveProperty('pickupPromisedAt');
  });

  it('maps a scheduled order to a BOOKING occupancy at its slot', () => {
    const [booking] = buildPlannerBookings(
      [
        bookableOrder({
          mechanic_id: 'employee-1',
          mechanic: { name: 'Ada Lovelace' },
        }),
      ],
      null,
    );

    expect(booking).toEqual({
      orderId: 'wo-1',
      orderNumber: 'WO-2026-0001',
      status: 'SCHEDULED',
      occupancyKind: 'BOOKING',
      bayId: 'bay-1',
      mechanicId: 'employee-1',
      mechanicName: 'Ada Lovelace',
      scheduledStartAt: '2026-08-24T08:00:00.000Z',
      scheduledEndAt: '2026-08-24T09:00:00.000Z',
      customer: null,
      vehicle: {
        id: 'v-1',
        make: 'VW',
        model: 'Golf',
        year: 2019,
        plate: 'W-1',
      },
    });
  });

  it('never flags a booking that left SCHEDULED, even with an old marker (AUT-2649)', () => {
    const [intake] = buildPlannerBookings(
      [
        bookableOrder({
          id: 'wo-intake',
          status: 'INTAKE',
          reschedule_notice_from_start_at: new Date('2026-08-21T08:00:00.000Z'),
        }),
      ],
      todayWindow,
    );

    expect(intake).not.toHaveProperty('customerNotInformed');
  });

  it('flags a booking whose customer is not yet told about the move (AUT-2078)', () => {
    const [open, told] = buildPlannerBookings(
      [
        bookableOrder({
          id: 'wo-open',
          reschedule_notice_from_start_at: new Date('2026-08-21T08:00:00.000Z'),
        }),
        bookableOrder({ id: 'wo-told', bay_id: 'bay-2' }),
      ],
      todayWindow,
    );

    expect(open.customerNotInformed).toBe(true);
    expect(told).not.toHaveProperty('customerNotInformed');
  });

  it('places an unscheduled order on the floor for the given window', () => {
    const [booking] = buildPlannerBookings(
      [
        bookableOrder({
          status: WorkshopOrderStatus.INTAKE,
          scheduled_start_at: null,
          scheduled_end_at: null,
        }),
      ],
      todayWindow,
    );

    expect(booking).toEqual(
      expect.objectContaining({
        orderId: 'wo-1',
        occupancyKind: 'UNSCHEDULED_ON_FLOOR',
        scheduledStartAt: '2026-08-21T05:30:00.000Z',
        scheduledEndAt: '2026-08-21T15:00:00.000Z',
      }),
    );
  });

  it('drops an unscheduled order when no floor window applies', () => {
    expect(
      buildPlannerBookings(
        [
          bookableOrder({
            status: WorkshopOrderStatus.INTAKE,
            scheduled_start_at: null,
            scheduled_end_at: null,
          }),
        ],
        null,
      ),
    ).toEqual([]);
  });

  it('drops orders that have no bay or no vehicle', () => {
    expect(
      buildPlannerBookings(
        [
          bookableOrder({ bay_id: null }),
          bookableOrder({ id: 'wo-2', vehicle: null }),
        ],
        null,
      ),
    ).toEqual([]);
  });

  it('names the customer by company, falling back to the person name', () => {
    const customer = {
      id: 'c-1',
      first_name: 'Ada',
      last_name: 'Lovelace',
      company_name: '  Garage GmbH  ',
    };

    const [byCompany] = buildPlannerBookings(
      [bookableOrder({ customer })],
      null,
    );
    const [byPerson] = buildPlannerBookings(
      [bookableOrder({ customer: { ...customer, company_name: null } })],
      null,
    );
    const [byBlankCompany] = buildPlannerBookings(
      [bookableOrder({ customer: { ...customer, company_name: '   ' } })],
      null,
    );

    expect(byCompany.customer).toEqual({
      id: 'c-1',
      displayName: 'Garage GmbH',
    });
    expect(byPerson.customer).toEqual({
      id: 'c-1',
      displayName: 'Ada Lovelace',
    });
    expect(byBlankCompany.customer).toEqual({
      id: 'c-1',
      displayName: 'Ada Lovelace',
    });
  });

  it('omits the plate when the vehicle has none', () => {
    const [booking] = buildPlannerBookings(
      [
        bookableOrder({
          vehicle: {
            id: 'v-2',
            make: 'Skoda',
            model: 'Octavia',
            year: 2021,
            plate: null,
          },
        }),
      ],
      null,
    );

    expect(booking.vehicle.plate).toBeUndefined();
  });

  describe('buildUnassignedOrders', () => {
    it('maps an intake order without a bay to an unassigned entry with its slot and mechanic', () => {
      const [entry] = buildUnassignedOrders([
        bookableOrder({
          id: 'wo-9',
          order_number: 'WO-2026-0009',
          status: WorkshopOrderStatus.INTAKE,
          bay_id: null,
          mechanic_id: 'employee-1',
          mechanic: { name: 'Lukas Hofer' },
        }),
      ]);

      expect(entry).toEqual({
        orderId: 'wo-9',
        orderNumber: 'WO-2026-0009',
        status: 'INTAKE',
        mechanicId: 'employee-1',
        mechanicName: 'Lukas Hofer',
        scheduledStartAt: '2026-08-24T08:00:00.000Z',
        scheduledEndAt: '2026-08-24T09:00:00.000Z',
        customer: null,
        vehicle: {
          id: 'v-1',
          make: 'VW',
          model: 'Golf',
          year: 2019,
          plate: 'W-1',
        },
      });
    });

    it('keeps orders without slot or vehicle and skips orders that have a bay', () => {
      const result = buildUnassignedOrders([
        bookableOrder({
          id: 'wo-2',
          bay_id: null,
          vehicle: null,
          scheduled_start_at: null,
          scheduled_end_at: null,
        }),
        bookableOrder({ id: 'wo-3' }),
      ]);

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        orderId: 'wo-2',
        scheduledStartAt: null,
        scheduledEndAt: null,
        vehicle: null,
      });
    });
  });
});
