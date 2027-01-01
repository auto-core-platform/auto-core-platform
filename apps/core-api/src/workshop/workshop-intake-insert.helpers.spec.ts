import { BadRequestException, NotFoundException } from '@nestjs/common';
import { WorkshopOrderPurpose, WorkshopOrderStatus } from '@prisma/client';
import {
  attachAppointmentTypeTaskIfRequested,
  attachPickerlTaskIfRequested,
  insertWorkshopOrder,
  tryPromoteScheduledOrder,
} from './workshop-intake-insert.helpers.js';
import { ORDER_WITH_RELATIONS } from './workshop-intake-query.helpers.js';
import { buildPlannerBookings } from './workshop-planner.bookings.js';
import { PICKERL_TASK_TITLE } from './workshop-pickerl.helpers.js';

const baseDto = {
  vehicleId: 'v-1',
  customerId: 'c-1',
  reportedIssue: 'Engine noise',
  notes: 'Urgent',
} as any;

function buildCreateTx() {
  return {
    customer: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    workshopOrder: {
      create: jest.fn().mockResolvedValue({ id: 'wo-1' }),
    },
    vehicle: {
      findFirst: jest.fn().mockResolvedValue({ mileage: 1000 }),
    },
  } as any;
}

describe('insertWorkshopOrder', () => {
  it('stores pickup promise, callback phone and approval limit on the tenant-scoped order (AUT-1962)', async () => {
    const tx = buildCreateTx();

    await insertWorkshopOrder({
      tx,
      tenantId: 'tenant-1',
      siteId: 'site-1',
      dto: {
        ...baseDto,
        pickupPromisedAt: '2026-12-10T16:00:00.000Z',
        callbackPhone: ' +43 660 1234567 ',
        approvalLimitCents: 20000,
      },
      purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
      booked: null,
      orderNumber: 'WO-1',
      serviceAdvisorId: null,
    });

    const { data } = tx.workshopOrder.create.mock.calls[0][0];
    expect(data.tenant_id).toBe('tenant-1');
    expect(data.pickup_promised_at).toEqual(
      new Date('2026-12-10T16:00:00.000Z'),
    );
    expect(data.callback_phone).toBe('+43 660 1234567');
    expect(data.approval_limit_cents).toBe(20000);
    expect(data.mileage_before_intake).toEqual({ mileage: 1000 });
  });

  it('leaves the commitments unset when intake sends none (AUT-1962)', async () => {
    const tx = buildCreateTx();

    await insertWorkshopOrder({
      tx,
      tenantId: 'tenant-1',
      siteId: 'site-1',
      dto: { ...baseDto, callbackPhone: '   ' },
      purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
      booked: null,
      orderNumber: 'WO-1',
      serviceAdvisorId: null,
    });

    const { data } = tx.workshopOrder.create.mock.calls[0][0];
    expect(data).not.toHaveProperty('pickup_promised_at');
    expect(data).not.toHaveProperty('callback_phone');
    expect(data).not.toHaveProperty('approval_limit_cents');
  });

  it('starts an unbooked order at intake without a bay or slot', async () => {
    const tx = buildCreateTx();

    await insertWorkshopOrder({
      tx,
      tenantId: 'tenant-1',
      siteId: 'site-1',
      dto: baseDto,
      purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
      booked: null,
      orderNumber: 'WO-1',
      serviceAdvisorId: null,
    });

    const { data } = tx.workshopOrder.create.mock.calls[0][0];
    expect(data.status).toBe(WorkshopOrderStatus.INTAKE);
    expect(data.bay_id).toBeUndefined();
    expect(data.scheduled_start_at).toBeUndefined();
  });

  it('keeps a provided start and end and shows it in the planner on that day', async () => {
    const tx = buildCreateTx();

    await insertWorkshopOrder({
      tx,
      tenantId: 'tenant-1',
      siteId: 'site-1',
      dto: {
        ...baseDto,
        bayId: 'bay-1',
        scheduledStartAt: '2026-10-20T08:00:00.000Z',
        scheduledEndAt: '2026-10-20T10:00:00.000Z',
      },
      purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
      booked: null,
      orderNumber: 'WO-1',
      serviceAdvisorId: null,
    });

    const { data } = tx.workshopOrder.create.mock.calls[0][0];
    expect(data.status).toBe(WorkshopOrderStatus.INTAKE);
    expect(data.scheduled_start_at).toEqual(new Date('2026-10-20T08:00:00Z'));
    expect(data.scheduled_end_at).toEqual(new Date('2026-10-20T10:00:00Z'));

    const range = {
      from: new Date('2026-10-20T00:00:00Z'),
      to: new Date('2026-10-21T00:00:00Z'),
    };
    const matchesPlannerFilter =
      data.scheduled_start_at < range.to && data.scheduled_end_at > range.from;
    expect(matchesPlannerFilter).toBe(true);
    const [booking] = buildPlannerBookings(
      [
        {
          id: 'wo-1',
          order_number: 'WO-1',
          status: data.status,
          bay_id: data.bay_id,
          mechanic_id: null,
          mechanic: null,
          customer: null,
          vehicle: {
            id: 'v-1',
            make: 'VW',
            model: 'Golf',
            year: 2020,
            plate: 'W-1',
          },
          scheduled_start_at: data.scheduled_start_at,
          scheduled_end_at: data.scheduled_end_at,
        },
      ],
      null,
    );
    expect(booking).toEqual(
      expect.objectContaining({
        occupancyKind: 'BOOKING',
        scheduledStartAt: '2026-10-20T08:00:00.000Z',
        scheduledEndAt: '2026-10-20T10:00:00.000Z',
      }),
    );
  });

  it.each([
    [
      'start only',
      { scheduledStartAt: '2026-10-20T08:00:00.000Z' },
      'WORKSHOP_SCHEDULE_END_REQUIRED',
    ],
    [
      'end only',
      { scheduledEndAt: '2026-10-20T10:00:00.000Z' },
      'WORKSHOP_SCHEDULE_START_REQUIRED',
    ],
    [
      'end equals start',
      {
        scheduledStartAt: '2026-10-20T08:00:00.000Z',
        scheduledEndAt: '2026-10-20T08:00:00.000Z',
      },
      'WORKSHOP_SCHEDULE_END_BEFORE_START',
    ],
    [
      'end before start',
      {
        scheduledStartAt: '2026-10-20T10:00:00.000Z',
        scheduledEndAt: '2026-10-20T08:00:00.000Z',
      },
      'WORKSHOP_SCHEDULE_END_BEFORE_START',
    ],
    [
      'unparsable start',
      {
        scheduledStartAt: 'not-a-date',
        scheduledEndAt: '2026-10-20T10:00:00.000Z',
      },
      'WORKSHOP_SCHEDULE_END_BEFORE_START',
    ],
    [
      'unparsable end',
      {
        scheduledStartAt: '2026-10-20T08:00:00.000Z',
        scheduledEndAt: 'not-a-date',
      },
      'WORKSHOP_SCHEDULE_END_BEFORE_START',
    ],
  ])('rejects an unbooked order with %s', async (_label, window, code) => {
    const tx = buildCreateTx();

    await expect(
      insertWorkshopOrder({
        tx,
        tenantId: 'tenant-1',
        siteId: 'site-1',
        dto: { ...baseDto, ...window },
        purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
        booked: null,
        orderNumber: 'WO-1',
        serviceAdvisorId: null,
      }),
    ).rejects.toMatchObject({ response: { code } });
    expect(tx.workshopOrder.create).not.toHaveBeenCalled();
  });

  it('schedules a booked order into the reserved bay, mechanic and slot', async () => {
    const tx = buildCreateTx();
    const start = new Date('2026-10-20T08:00:00Z');
    const end = new Date('2026-10-20T10:00:00Z');

    await insertWorkshopOrder({
      tx,
      tenantId: 'tenant-1',
      siteId: 'site-1',
      dto: baseDto,
      purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
      booked: { bayId: 'bay-1', mechanicId: 'm-1', start, end },
      orderNumber: 'WO-1',
      serviceAdvisorId: null,
    });

    expect(tx.workshopOrder.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        status: WorkshopOrderStatus.SCHEDULED,
        bay_id: 'bay-1',
        mechanic_id: 'm-1',
        scheduled_start_at: start,
        scheduled_end_at: end,
      }),
      include: ORDER_WITH_RELATIONS,
    });
  });

  it('stores no customer for stock-prep orders', async () => {
    const tx = buildCreateTx();

    await insertWorkshopOrder({
      tx,
      tenantId: 'tenant-1',
      siteId: 'site-1',
      dto: baseDto,
      purpose: WorkshopOrderPurpose.STOCK_PREP,
      booked: null,
      orderNumber: 'WO-1',
      serviceAdvisorId: null,
    });

    expect(
      tx.workshopOrder.create.mock.calls[0][0].data.customer_id,
    ).toBeNull();
  });

  it('stores odometer and fuel level as not captured (null) when they are omitted', async () => {
    const tx = buildCreateTx();

    await insertWorkshopOrder({
      tx,
      tenantId: 'tenant-1',
      siteId: 'site-1',
      dto: { vehicleId: 'v-1' },
      purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
      booked: null,
      orderNumber: 'WO-1',
      serviceAdvisorId: null,
    });

    expect(tx.workshopOrder.create.mock.calls[0][0].data).toEqual(
      expect.objectContaining({ odometer: null, fuel_level: null }),
    );
  });
});

describe('service adviser of an order (AUT-4906)', () => {
  it.each(['emp-1', null])('stores %s on a new order', async (adviser) => {
    const tx = buildCreateTx();

    await insertWorkshopOrder({
      tx,
      tenantId: 'tenant-1',
      siteId: 'site-1',
      dto: baseDto,
      purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
      booked: null,
      orderNumber: 'WO-1',
      serviceAdvisorId: adviser,
    });

    expect(
      tx.workshopOrder.create.mock.calls[0][0].data.service_advisor_id,
    ).toBe(adviser);
  });

  async function takeOver(receivingAdvisorId: string | null) {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = {
      vehicle: { findFirst: jest.fn().mockResolvedValue({ mileage: 100 }) },
      workshopTaskLineItem: { findMany: jest.fn().mockResolvedValue([]) },
      workshopOrder: {
        updateMany,
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'wo-1',
            scheduled_start_at: new Date('2026-12-14T08:00:00Z'),
          },
        ]),
        findFirst: jest.fn().mockResolvedValue({ id: 'wo-1' }),
      },
    } as any;
    await tryPromoteScheduledOrder(
      tx,
      'tenant-1',
      'site-1',
      { vehicleId: 'v-1', scheduledOrderId: 'wo-1' } as any,
      { appendInTx: jest.fn() } as any,
      receivingAdvisorId,
    );
    return updateMany;
  }

  it('fills only an empty adviser of a taken-over appointment and marks it in the snapshot', async () => {
    const updateMany = await takeOver('emp-1');

    expect(updateMany).toHaveBeenCalledTimes(2);
    expect(updateMany.mock.calls[0][0].data).not.toHaveProperty(
      'service_advisor_id',
    );
    const snapshot = updateMany.mock.calls[0][0].data.intake_snapshot;
    expect(snapshot).toEqual(expect.any(Object));
    expect(updateMany.mock.calls[1][0]).toEqual({
      where: {
        id: 'wo-1',
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        service_advisor_id: null,
      },
      data: {
        service_advisor_id: 'emp-1',
        intake_snapshot: { ...snapshot, filledServiceAdvisorId: 'emp-1' },
      },
    });
  });

  it('leaves the adviser alone when the receiving person is none', async () => {
    expect(await takeOver(null)).toHaveBeenCalledTimes(1);
  });
});

describe('attachPickerlTaskIfRequested', () => {
  const order = { id: 'wo-1' } as any;
  const reloaded = {
    id: 'wo-1',
    tasks: [{ title: PICKERL_TASK_TITLE }],
  } as any;

  it('returns the order untouched when no §57a task is requested', async () => {
    const tx = {} as any;

    await expect(
      attachPickerlTaskIfRequested(tx, 'tenant-1', 'site-1', order, false),
    ).resolves.toBe(order);
    await expect(
      attachPickerlTaskIfRequested(tx, 'tenant-1', 'site-1', order, undefined),
    ).resolves.toBe(order);
  });

  it('creates the §57a task from the active template and reloads the order', async () => {
    const tx = {
      inspectionTemplate: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'tpl-1', title: 'Checklist', items: [] }),
      },
      workshopTask: { create: jest.fn().mockResolvedValue({ id: 'task-1' }) },
      workshopInspection: { create: jest.fn().mockResolvedValue({}) },
      workshopOrder: {
        findFirstOrThrow: jest.fn().mockResolvedValue(reloaded),
      },
    } as any;

    await expect(
      attachPickerlTaskIfRequested(tx, 'tenant-1', 'site-1', order, true),
    ).resolves.toBe(reloaded);
    expect(tx.workshopTask.create).toHaveBeenCalledWith({
      data: {
        tenant_id: 'tenant-1',
        workshop_order_id: 'wo-1',
        title: PICKERL_TASK_TITLE,
        is_pickerl: true,
      },
    });
    expect(tx.workshopOrder.findFirstOrThrow).toHaveBeenCalledWith({
      where: { id: 'wo-1', tenant_id: 'tenant-1', site_id: 'site-1' },
      include: ORDER_WITH_RELATIONS,
    });
  });

  it('fails without creating a partial task when the tenant has no §57a template', async () => {
    const tx = {
      inspectionTemplate: { findFirst: jest.fn().mockResolvedValue(null) },
      workshopTask: { create: jest.fn() },
    } as any;

    await expect(
      attachPickerlTaskIfRequested(tx, 'tenant-1', 'site-1', order, true),
    ).rejects.toThrow(NotFoundException);
    expect(tx.workshopTask.create).not.toHaveBeenCalled();
  });
});

describe('attachPickerlTaskIfRequested at intake (AUT-3922)', () => {
  const order = { id: 'wo-1', vehicle_id: 'v-1' } as any;

  it('adds no second §57a task while an open order of the vehicle has one', async () => {
    const tx = {
      workshopOrder: { findFirst: jest.fn().mockResolvedValue({ id: 'wo-0' }) },
      workshopTask: { create: jest.fn() },
    } as any;

    await expect(
      attachPickerlTaskIfRequested(tx, 'tenant-1', 'site-1', order, true, true),
    ).resolves.toBe(order);
    expect(tx.workshopOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          vehicle_id: 'v-1',
        }),
      }),
    );
    expect(tx.workshopTask.create).not.toHaveBeenCalled();
  });

  it('adds the §57a task when no open order has one', async () => {
    const tx = {
      inspectionTemplate: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'tpl-1', title: 'Checklist', items: [] }),
      },
      workshopTask: { create: jest.fn().mockResolvedValue({ id: 'task-1' }) },
      workshopInspection: { create: jest.fn().mockResolvedValue({}) },
      workshopOrder: {
        findFirst: jest.fn().mockResolvedValue(null),
        findFirstOrThrow: jest.fn().mockResolvedValue(order),
      },
    } as any;

    await attachPickerlTaskIfRequested(
      tx,
      'tenant-1',
      'site-1',
      order,
      true,
      true,
    );
    expect(tx.workshopTask.create).toHaveBeenCalledTimes(1);
  });
});

describe('attachAppointmentTypeTaskIfRequested (AUT-2077)', () => {
  const order = { id: 'wo-1' } as any;
  const reloaded = { id: 'wo-1', tasks: [{ title: 'Service' }] } as any;

  it('returns the order untouched without an appointment type', async () => {
    const tx = { workshopAppointmentType: { findFirst: jest.fn() } } as any;
    await expect(
      attachAppointmentTypeTaskIfRequested(
        tx,
        'tenant-1',
        'site-1',
        order,
        undefined,
      ),
    ).resolves.toBe(order);
    expect(tx.workshopAppointmentType.findFirst).not.toHaveBeenCalled();
  });

  it('creates the type task tenant-scoped and reloads the order', async () => {
    const tx = {
      workshopAppointmentType: {
        findFirst: jest.fn().mockResolvedValue({ id: 'type-1' }),
        findFirstOrThrow: jest.fn().mockResolvedValue({
          name: 'Service',
          seed_key: null,
          default_duration_minutes: 120,
        }),
      },
      workshopTask: { create: jest.fn() },
      workshopOrder: {
        findFirstOrThrow: jest.fn().mockResolvedValue(reloaded),
      },
    } as any;

    await expect(
      attachAppointmentTypeTaskIfRequested(
        tx,
        'tenant-1',
        'site-1',
        order,
        'type-1',
      ),
    ).resolves.toBe(reloaded);
    expect(tx.workshopAppointmentType.findFirst).toHaveBeenCalledWith({
      where: { id: 'type-1', tenant_id: 'tenant-1', is_active: true },
      select: { id: true },
    });
    expect(tx.workshopTask.create).toHaveBeenCalledWith({
      data: {
        tenant_id: 'tenant-1',
        workshop_order_id: 'wo-1',
        title: 'Service',
        mechanic_notes: '120 min',
      },
    });
  });

  it('rejects an unknown, inactive or foreign-tenant type without creating a task', async () => {
    const tx = {
      workshopAppointmentType: { findFirst: jest.fn().mockResolvedValue(null) },
      workshopTask: { create: jest.fn() },
    } as any;
    await expect(
      attachAppointmentTypeTaskIfRequested(
        tx,
        'tenant-1',
        'site-1',
        order,
        'type-x',
      ),
    ).rejects.toThrow(NotFoundException);
    expect(tx.workshopTask.create).not.toHaveBeenCalled();
  });
});
