import { describe, expect, it, vi } from 'vitest';
import { WorkshopOrderStatus } from '@prisma/client';
import {
  executeGetIntakeUndoStatus,
  executeUndoIntake,
} from './workshop-order-intake-undo.helpers.js';
import type { WorkshopIntakeServices } from './workshop-intake-update.helpers.js';

const HOUR = 3_600_000;
const inDays = (days: number) =>
  new Date(Date.now() + days * 24 * HOUR).toISOString();
const START = inDays(2);
const END = new Date(Date.parse(START) + 2 * HOUR).toISOString();

const SNAPSHOT = {
  takenAt: '2026-12-20T07:00:00.000Z',
  order: {
    reported_issue: 'Brakes',
    notes: 'Call first',
    bay_id: 'bay-1',
    mechanic_id: 'mech-1',
    key_tag: null,
    bill_to_customer_id: null,
    scheduled_start_at: START,
    scheduled_end_at: END,
    reschedule_notice_from_start_at: null,
  },
  vehicleMileage: 1000,
  deferredLines: [
    {
      id: 'line-1',
      workshop_task_id: 'task-1',
      quantity: '2',
      part_execution_status: null,
      line_discount_value: null,
    },
  ],
};

const found = (row: unknown) => vi.fn().mockResolvedValue(row);

function build(overrides: Record<string, unknown> = {}) {
  const order = {
    id: 'wo-1',
    status: WorkshopOrderStatus.INTAKE,
    site_id: 's-1',
    purpose: 'CUSTOMER_REPAIR',
    staging_location_id: null,
    vehicle_id: 'v-1',
    odometer: 5000,
    bill_to_customer_id: null,
    bay_id: 'bay-2',
    scheduled_start_at: new Date(START),
    scheduled_end_at: new Date(END),
    intake_snapshot: SNAPSHOT,
    ...overrides,
  };
  const db = {
    workshopOrder: {
      findFirst: found(order),
      updateMany: found({ count: 1 }),
      findFirstOrThrow: found({
        ...order,
        status: WorkshopOrderStatus.SCHEDULED,
        bay_id: 'bay-1',
      }),
    },
    workshopTask: { findFirst: found(null), findMany: found([]) },
    laborEntry: { findFirst: found(null) },
    workshopCheckIn: {
      findFirst: found(null),
      updateMany: found({ count: 1 }),
    },
    workshopRepairOrder: {
      findFirst: found(null),
      deleteMany: found({ count: 1 }),
    },
    signatureRequest: { findFirst: found(null) },
    invoice: { findFirst: found(null) },
    partsReservation: {
      findMany: found([{ id: 'r-1', workshop_task_line_item_id: 'line-1' }]),
    },
    workshopTaskLineItem: {
      updateMany: found({ count: 1 }),
      findMany: found([]),
    },
    vehicle: { updateMany: found({ count: 1 }) },
  };
  const services = {
    tenantContext: {
      getTenantId: found('t-1'),
      getAuthenticatedUser: vi.fn(() => ({ role: 'OWNER' })),
    },
    siteContext: {
      getSiteId: found('s-1'),
      listAuthorizedSiteIds: found(['s-1']),
    },
    prisma: {
      ...db,
      $transaction: vi.fn((work: (tx: unknown) => unknown) => work(db)),
    },
    scheduleService: { assertBayFreeForOrder: found({}) },
    partsRequisitionService: { releaseReservation: found(undefined) },
    domainEventStore: { appendInTx: found(undefined) },
  };
  return { db, services: services as unknown as WorkshopIntakeServices };
}

describe('taking back an accepted appointment (AUT-3915)', () => {
  it('restores time, bay, mechanic and texts and releases intake reservations', async () => {
    const { db, services } = build();

    await executeUndoIntake(services, 'wo-1', {});

    expect(db.workshopOrder.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'wo-1',
        tenant_id: 't-1',
        site_id: 's-1',
        status: WorkshopOrderStatus.INTAKE,
      },
      data: expect.objectContaining({
        ...SNAPSHOT.order,
        status: WorkshopOrderStatus.SCHEDULED,
      }),
    });
    expect(services.scheduleService.assertBayFreeForOrder).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: 'wo-1', bayId: 'bay-1' }),
    );
    expect(
      services.partsRequisitionService.releaseReservation,
    ).toHaveBeenCalledWith('r-1', {}, db);
    expect(db.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
      where: { id: 'line-1', tenant_id: 't-1' },
      data: {
        quantity: '2',
        part_execution_status: null,
        line_discount_value: null,
        deferred_part_reservation: true,
      },
    });
    expect(db.vehicle.updateMany).toHaveBeenCalledWith({
      where: { id: 'v-1', tenant_id: 't-1', mileage: 5000 },
      data: { mileage: 1000 },
    });
    // AUT-4041: the tag entered during the taken-back intake leaves the order (above) and the draft.
    expect(db.workshopCheckIn.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 't-1', workshop_order_id: 'wo-1', status: 'DRAFT' },
      data: { key_tag: '', revision: { increment: 1 } },
    });
  });

  it('drops printed repair orders when the payer is taken back (AUT-4909)', async () => {
    const { db, services } = build({ bill_to_customer_id: 'intake-payer' });

    await executeUndoIntake(services, 'wo-1', {});

    expect(db.workshopRepairOrder.deleteMany).toHaveBeenCalledWith({
      where: { tenant_id: 't-1', workshop_order_id: 'wo-1', status: 'PRINTED' },
    });
  });

  it('keeps printed repair orders when the payer stays (AUT-4909)', async () => {
    const { db, services } = build({
      bill_to_customer_id: SNAPSHOT.order.bill_to_customer_id,
    });

    await executeUndoIntake(services, 'wo-1', {});

    expect(db.workshopRepairOrder.deleteMany).not.toHaveBeenCalled();
  });

  it('removes only the service adviser the intake filled in (AUT-4906)', async () => {
    const { db, services } = build({
      intake_snapshot: { ...SNAPSHOT, filledServiceAdvisorId: 'emp-1' },
    });

    await executeUndoIntake(services, 'wo-1', {});

    // A person chosen later does not match the where and stays.
    expect(db.workshopOrder.updateMany).toHaveBeenLastCalledWith({
      where: {
        id: 'wo-1',
        tenant_id: 't-1',
        site_id: 's-1',
        service_advisor_id: 'emp-1',
      },
      data: { service_advisor_id: null },
    });
  });

  it('leaves the service adviser alone when the intake filled none', async () => {
    const { db, services } = build();

    await executeUndoIntake(services, 'wo-1', {});

    expect(
      JSON.stringify(db.workshopOrder.updateMany.mock.calls),
    ).not.toContain('service_advisor_id');
  });

  it('takes a new time and keeps the old one for the customer notice', async () => {
    const { db, services } = build();

    const startAt = inDays(3);
    const endAt = new Date(Date.parse(startAt) + 2 * HOUR).toISOString();

    await executeUndoIntake(services, 'wo-1', {
      slot: { bayId: 'bay-3', startAt, endAt },
    });

    expect(db.workshopOrder.updateMany.mock.calls[0][0].data).toMatchObject({
      bay_id: 'bay-3',
      scheduled_start_at: new Date(startAt),
      reschedule_notice_from_start_at: START,
    });
  });

  it.each([
    ['an end before the start', inDays(3), inDays(2), 400],
    ['a start in the past', inDays(-2), inDays(-1), 422],
  ])(
    'writes nothing for a new time with %s',
    async (_case, startAt, endAt, status) => {
      const { db, services } = build();

      await expect(
        executeUndoIntake(services, 'wo-1', {
          slot: { bayId: 'bay-3', startAt, endAt },
        }),
      ).rejects.toMatchObject({ status });
      expect(db.workshopOrder.updateMany).not.toHaveBeenCalled();
    },
  );

  it('passes on a taken bay so nothing is restored', async () => {
    const { services } = build();
    vi
      .mocked(services.scheduleService.assertBayFreeForOrder)
      .mockRejectedValue(new Error('WORKSHOP_BAY_OCCUPIED'));

    await expect(executeUndoIntake(services, 'wo-1', {})).rejects.toThrow(
      'WORKSHOP_BAY_OCCUPIED',
    );
    expect(
      services.partsRequisitionService.releaseReservation,
    ).not.toHaveBeenCalled();
  });

  it.each([
    ['a started task', 'workshopTask', 'WORKSHOP_INTAKE_UNDO_WORK_STARTED'],
    ['a signed check-in', 'workshopCheckIn', 'WORKSHOP_INTAKE_UNDO_SIGNED'],
    [
      'a signed repair order',
      'workshopRepairOrder',
      'WORKSHOP_INTAKE_UNDO_SIGNED',
    ],
    ['a signature', 'signatureRequest', 'WORKSHOP_INTAKE_UNDO_SIGNED'],
    ['an invoice', 'invoice', 'WORKSHOP_INTAKE_UNDO_SIGNED'],
  ] as const)('is locked by %s', async (_name, model, code) => {
    const { db, services } = build();
    db[model].findFirst.mockResolvedValue({ id: 'x' });

    await expect(executeUndoIntake(services, 'wo-1', {})).rejects.toMatchObject(
      { response: { code } },
    );
  });

  it('refuses an order that was not accepted from an appointment', async () => {
    const { services } = build({ intake_snapshot: null });

    await expect(executeUndoIntake(services, 'wo-1', {})).rejects.toMatchObject(
      { response: { code: 'WORKSHOP_INTAKE_UNDO_UNAVAILABLE' } },
    );
    await expect(executeGetIntakeUndoStatus(services, 'wo-1')).resolves.toEqual(
      { available: false, block: null },
    );
  });

  it('reports why the way back is locked once work runs', async () => {
    const { services } = build({ status: WorkshopOrderStatus.IN_PROGRESS });

    await expect(executeGetIntakeUndoStatus(services, 'wo-1')).resolves.toEqual(
      { available: true, block: 'WORK_STARTED' },
    );
    await expect(executeUndoIntake(services, 'wo-1', {})).rejects.toMatchObject(
      { response: { code: 'WORKSHOP_INTAKE_UNDO_WORK_STARTED' } },
    );
  });
});
