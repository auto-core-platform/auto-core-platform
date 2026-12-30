import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { bootstrapE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { sendWhileWorkHoldsTask } from './helpers/workshop-lock-order.js';
import { teardownTestApp } from './test-lifecycle.js';

const HOUR = 3_600_000;

describe('AUT-3915 take back the intake of an appointment (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createE2eTenant>>;
  let siteId: string;
  let bayId: string;
  let seq = 0;

  beforeAll(async () => {
    ({ app, basePrisma } = await bootstrapE2eApp());
    tenant = await createE2eTenant(app, basePrisma, 'aut3915');
    siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
    const bay = await tenant.prisma.bay.create({
      data: { tenant_id: tenant.tenantId, site_id: siteId, name: 'AUT3915' },
    });
    bayId = bay.id;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  const auth = () => `Bearer ${tenant.authToken}`;
  const http = () => request(app.getHttpServer());

  /** A planned order on a future day of its own, so the cases never share a slot. */
  async function newAppointment() {
    seq += 1;
    const customer = await tenant.prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Synthetic',
        last_name: `Customer ${seq}`,
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
      },
    });
    const vehicle = await tenant.prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Synthetic',
        model: 'Car',
        year: 2020,
        mileage: 1000,
        vin: `AUT3915${String(seq).padStart(10, '0')}`,
      },
    });
    const start = new Date(Date.now() + (seq + 2) * 24 * HOUR);
    const order = await tenant.prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        order_number: `AUT3915-${Date.now()}-${seq}`,
        status: 'SCHEDULED',
        bay_id: bayId,
        scheduled_start_at: start,
        scheduled_end_at: new Date(start.getTime() + 2 * HOUR),
        reported_issue: 'Brakes squeak',
      },
    });
    return { customer, vehicle, order };
  }

  const checkIn = (
    a: Awaited<ReturnType<typeof newAppointment>>,
    extra: Record<string, unknown> = {},
  ) =>
    http()
      .post('/api/workshop/orders')
      .set('Authorization', auth())
      .send({
        customerId: a.customer.id,
        vehicleId: a.vehicle.id,
        scheduledOrderId: a.order.id,
        odometer: 5000,
        fuelLevel: 50,
        reportedIssue: 'Typed for the wrong car',
        ...extra,
      });

  async function accept(...args: Parameters<typeof checkIn>) {
    await checkIn(...args).expect(201);
  }

  /** A part of the appointment that is in stock and only reserved at check-in. */
  async function addPlannedPart(orderId: string) {
    const { tenantId, prisma } = tenant;
    // Unique per attempt: the suite retries a failed test inside the same tenant.
    const code = `AUT3915-${Date.now()}`;
    const bin = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code,
        name: code,
        type: 'bin',
      },
    });
    const item = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: code,
        name: 'Synthetic part',
        cost_price: 4.5,
        retail_price: 9.9,
      },
    });
    const stock = await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: item.id,
        location_id: bin.id,
        quantity_on_hand: 5,
      },
    });
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: orderId,
        title: 'Brakes',
      },
    });
    const line = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: task.id,
        type: 'PART',
        item_no: item.sku,
        description: item.name,
        catalog_item_id: item.id,
        quantity: 2,
        unit_price: 9.9,
        part_execution_status: 'PENDING_PICK',
        deferred_part_reservation: true,
      },
    });
    const state = async () => ({
      line: await prisma.workshopTaskLineItem.findFirstOrThrow({
        where: { id: line.id, tenant_id: tenantId },
      }),
      reserved: Number(
        (
          await prisma.inventoryStock.findFirstOrThrow({
            where: { id: stock.id, tenant_id: tenantId },
          })
        ).quantity_reserved,
      ),
    });
    return { line, state };
  }

  const undo = (id: string, body: object = {}) =>
    http()
      .post(`/api/workshop/orders/${id}/intake-undo`)
      .set('Authorization', auth())
      .send(body);

  const reload = (id: string) =>
    tenant.prisma.workshopOrder.findFirstOrThrow({
      where: { id, tenant_id: tenant.tenantId },
    });

  it('restores the appointment as it was, including the vehicle mileage', async () => {
    const appointment = await newAppointment();
    await accept(appointment);
    expect((await reload(appointment.order.id)).status).toBe('INTAKE');

    const res = await undo(appointment.order.id).expect(200);

    expect(res.body.status).toBe('SCHEDULED');
    expect(res.body).not.toHaveProperty('intake_snapshot');
    expect(res.body.intakeUndoOffered).toBe(false);
    const after = await reload(appointment.order.id);
    expect(after).toMatchObject({
      status: 'SCHEDULED',
      bay_id: bayId,
      mechanic_id: null,
      scheduled_start_at: appointment.order.scheduled_start_at,
      scheduled_end_at: appointment.order.scheduled_end_at,
      reported_issue: 'Brakes squeak',
      odometer: null,
      fuel_level: null,
      intake_snapshot: null,
    });
    const vehicle = await tenant.prisma.vehicle.findFirstOrThrow({
      where: { id: appointment.vehicle.id, tenant_id: tenant.tenantId },
    });
    expect(vehicle.mileage).toBe(1000);
  });

  it('restores the payer of the appointment (AUT-3911)', async () => {
    const { tenantId, prisma } = tenant;
    await prisma.financeSettings.upsert({
      where: { tenant_id: tenantId },
      create: {
        tenant_id: tenantId,
        workshop_order_prefix: 'WO-',
        split_invoicing_enabled: true,
      },
      update: { split_invoicing_enabled: true },
    });
    const appointment = await newAppointment();
    await prisma.workshopOrder.update({
      where: { id: appointment.order.id, tenant_id: tenantId },
      data: { default_cost_bearer: 'WARRANTY' },
    });
    await accept(appointment, { defaultCostBearer: 'CUSTOMER' });
    expect((await reload(appointment.order.id)).default_cost_bearer).toBe(
      'CUSTOMER',
    );

    await undo(appointment.order.id).expect(200);

    expect((await reload(appointment.order.id)).default_cost_bearer).toBe(
      'WARRANTY',
    );
  });

  it('keeps a planned part through take-back and reserves it again', async () => {
    const appointment = await newAppointment();
    const { tenantId, prisma } = tenant;
    const { line, state } = await addPlannedPart(appointment.order.id);

    await accept(appointment);
    expect((await state()).reserved).toBe(2);

    await undo(appointment.order.id).expect(200);
    const back = await state();
    expect(back.reserved).toBe(0);
    expect(Number(back.line.quantity)).toBe(2);
    expect(back.line.part_execution_status).toBe('PENDING_PICK');
    expect(back.line.deferred_part_reservation).toBe(true);

    await accept(appointment);
    expect((await state()).reserved).toBe(2);

    // Taken back once more and the part removed: it keeps its released reservation, so the line is only cancelled.
    await undo(appointment.order.id).expect(200);
    await prisma.workshopTaskLineItem.updateMany({
      where: { id: line.id, tenant_id: tenantId },
      data: { part_execution_status: 'CANCELLED', quantity: 0 },
    });
    await accept(appointment);
    expect((await state()).reserved).toBe(0);
  });

  it('waits for work on a task without holding the order', async () => {
    const { tenantId, prisma } = tenant;
    const appointment = await newAppointment();
    await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: appointment.order.id,
        title: 'Brakes',
      },
    });
    await accept(appointment);

    const response = await sendWhileWorkHoldsTask(
      {
        prisma: basePrisma,
        tenantPrisma: prisma,
        tenantId,
        workshopOrderId: appointment.order.id,
      },
      () => undo(appointment.order.id),
    );

    expect(response.status).toBe(200);
    expect((await reload(appointment.order.id)).status).toBe('SCHEDULED');
  }, 30_000);

  it('checks in with a planned part and waits for work on a task without holding site or order', async () => {
    const { tenantId, prisma } = tenant;
    const appointment = await newAppointment();
    const { state } = await addPlannedPart(appointment.order.id);

    const response = await sendWhileWorkHoldsTask(
      {
        prisma: basePrisma,
        tenantPrisma: prisma,
        tenantId,
        workshopOrderId: appointment.order.id,
      },
      () => checkIn(appointment),
    );

    expect(response.status).toBe(201);
    expect((await reload(appointment.order.id)).status).toBe('INTAKE');
    expect((await state()).reserved).toBe(2);
  }, 30_000);

  it('names a taken bay, keeps the order accepted and takes a new time', async () => {
    const appointment = await newAppointment();
    await accept(appointment);
    const other = await newAppointment();
    // The accepted order was moved away and its old slot booked by someone else.
    const later = new Date(
      appointment.order.scheduled_start_at!.getTime() + 4 * HOUR,
    );
    await tenant.prisma.workshopOrder.updateMany({
      where: { id: appointment.order.id, tenant_id: tenant.tenantId },
      data: {
        scheduled_start_at: later,
        scheduled_end_at: new Date(later.getTime() + HOUR),
      },
    });
    await tenant.prisma.workshopOrder.updateMany({
      where: { id: other.order.id, tenant_id: tenant.tenantId },
      data: {
        scheduled_start_at: appointment.order.scheduled_start_at,
        scheduled_end_at: appointment.order.scheduled_end_at,
      },
    });

    const taken = await undo(appointment.order.id).expect(409);
    expect(taken.body.code).toBe('WORKSHOP_BAY_OCCUPIED');
    expect((await reload(appointment.order.id)).status).toBe('INTAKE');

    const start = new Date(later.getTime() + 24 * HOUR * 30);
    await undo(appointment.order.id, {
      slot: {
        bayId,
        startAt: start.toISOString(),
        endAt: new Date(start.getTime() + HOUR).toISOString(),
      },
    }).expect(200);
    expect(await reload(appointment.order.id)).toMatchObject({
      status: 'SCHEDULED',
      scheduled_start_at: start,
      reschedule_notice_from_start_at: appointment.order.scheduled_start_at,
    });
  });

  it('is locked with a reason once work started', async () => {
    const appointment = await newAppointment();
    await accept(appointment);
    await tenant.prisma.workshopTask.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_order_id: appointment.order.id,
        title: 'Brakes',
        status: 'IN_PROGRESS',
      },
    });

    const status = await http()
      .get(`/api/workshop/orders/${appointment.order.id}/intake-undo`)
      .set('Authorization', auth())
      .expect(200);
    expect(status.body).toEqual({ available: true, block: 'WORK_STARTED' });
    const res = await undo(appointment.order.id).expect(409);
    expect(res.body.code).toBe('WORKSHOP_INTAKE_UNDO_WORK_STARTED');
  });

  it('does not reach an order of another tenant', async () => {
    const appointment = await newAppointment();
    await accept(appointment);
    const stranger = await createE2eTenant(app, basePrisma, 'aut3915b');
    try {
      await http()
        .post(`/api/workshop/orders/${appointment.order.id}/intake-undo`)
        .set('Authorization', `Bearer ${stranger.authToken}`)
        .send({})
        .expect(404);
    } finally {
      await cleanupTestTenantGraph(basePrisma, stranger.tenantId);
    }
  });
});
