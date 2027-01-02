import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { bootstrapE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  resolveTestMainSiteId,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('AUT-4030 correct customer or vehicle of an order (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createE2eTenant>>;
  let siteId: string;
  let seq = 0;

  beforeAll(async () => {
    ({ app, basePrisma } = await bootstrapE2eApp());
    tenant = await createE2eTenant(app, basePrisma, 'aut4030');
    siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  const auth = () => `Bearer ${tenant.authToken}`;
  const http = () => request(app.getHttpServer());

  function newCustomer(name: string) {
    return tenant.prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Synthetic',
        last_name: name,
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
      },
    });
  }

  function newVehicle(plate: string, mileage = 1000) {
    seq += 1;
    return tenant.prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Synthetic',
        model: 'Car',
        year: 2020,
        plate: `${plate}-${seq}`,
        mileage,
        vin: `AUT4030${String(seq).padStart(10, '0')}`,
      },
    });
  }

  /** An accepted order with one task, a note and an odometer reading. */
  async function newOrder() {
    const customer = await newCustomer(`Bauer ${++seq}`);
    const vehicle = await newVehicle('W-ALT');
    const res = await http()
      .post('/api/workshop/orders')
      .set('Authorization', auth())
      .send({
        customerId: customer.id,
        vehicleId: vehicle.id,
        odometer: 5000,
        fuelLevel: 50,
        reportedIssue: 'Brakes squeak',
      })
      .expect(201);
    const orderId = res.body.id as string;
    await tenant.prisma.workshopTask.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_order_id: orderId,
        title: 'Check brakes',
      },
    });
    return { orderId, customer, vehicle };
  }

  const patch = (orderId: string, body: object) =>
    http()
      .patch(`/api/workshop/orders/${orderId}`)
      .set('Authorization', auth())
      .send(body);

  const status = (orderId: string) =>
    http()
      .get(`/api/workshop/orders/${orderId}/party-change`)
      .set('Authorization', auth())
      .expect(200);

  const mileageOf = async (id: string) =>
    (
      await tenant.prisma.vehicle.findFirstOrThrow({
        where: { id, tenant_id: tenant.tenantId },
      })
    ).mileage;

  it('changes vehicle and customer, keeps the tasks and lists both in the history', async () => {
    const { orderId, customer, vehicle } = await newOrder();
    const otherVehicle = await newVehicle('W-NEU');
    const otherCustomer = await newCustomer('Richtig');

    expect((await status(orderId)).body).toEqual({
      available: true,
      block: null,
      vehicleBlocked: false,
    });
    await patch(orderId, { vehicleId: otherVehicle.id }).expect(200);
    const res = await patch(orderId, {
      customerId: otherCustomer.id,
    }).expect(200);

    expect(res.body).toMatchObject({
      vehicle_id: otherVehicle.id,
      customer_id: otherCustomer.id,
      reported_issue: 'Brakes squeak',
    });
    expect(res.body.tasks).toEqual([
      expect.objectContaining({ title: 'Check brakes' }),
    ]);
    // The reading belongs to the car that is in the shop; the wrong car gets its own back.
    expect(await mileageOf(otherVehicle.id)).toBe(5000);
    expect(await mileageOf(vehicle.id)).toBe(1000);

    const history = await http()
      .get(`/api/workshop/orders/${orderId}/intake-changes`)
      .set('Authorization', auth())
      .expect(200);
    expect(
      history.body.data.flatMap(
        (entry: { changes: object[] }) => entry.changes,
      ),
    ).toEqual([
      {
        field: 'customer',
        before: `Synthetic ${customer.last_name}`,
        after: 'Synthetic Richtig',
      },
      {
        field: 'vehicle',
        before: `${vehicle.plate} Synthetic Car`,
        after: `${otherVehicle.plate} Synthetic Car`,
      },
    ]);
  });

  it('warns about an open order of the new vehicle and changes after confirmation', async () => {
    const first = await newOrder();
    const second = await newOrder();

    const refused = await patch(second.orderId, {
      vehicleId: first.vehicle.id,
    }).expect(409);
    expect(refused.body).toMatchObject({
      code: 'VEHICLE_HAS_ACTIVE_ORDER',
      orderId: first.orderId,
    });

    const res = await patch(second.orderId, {
      vehicleId: first.vehicle.id,
      confirmedOpenOrderIds: [first.orderId],
    }).expect(200);
    expect(res.body.vehicle_id).toBe(first.vehicle.id);
  });

  async function newEstimateVersion(
    orderId: string,
    version: { status: 'SENT' | 'APPROVED'; sent_at: Date | null },
  ) {
    const estimate = await tenant.prisma.workshopEstimate.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        workshop_order_id: orderId,
        estimate_number: `KV-AUT4030-${++seq}-${Date.now()}`,
        year: new Date().getUTCFullYear(),
      },
    });
    await tenant.prisma.workshopEstimateVersion.create({
      data: {
        tenant_id: tenant.tenantId,
        estimate_id: estimate.id,
        version: 1,
        ...version,
      },
    });
  }

  it.each([
    ['sent', { status: 'SENT', sent_at: new Date() }],
    ['approved by phone', { status: 'APPROVED', sent_at: null }],
  ] as const)(
    'refuses both once an estimate was %s and names the reason',
    async (_label, version) => {
      const { orderId } = await newOrder();
      const otherVehicle = await newVehicle('W-KVA');
      const otherCustomer = await newCustomer('Kva');
      await newEstimateVersion(orderId, version);

      expect((await status(orderId)).body.block).toBe('ESTIMATE_SENT');
      for (const body of [
        { vehicleId: otherVehicle.id },
        { customerId: otherCustomer.id },
      ]) {
        const res = await patch(orderId, body).expect(409);
        expect(res.body.code).toBe('WORKSHOP_ORDER_PARTY_ESTIMATE_SENT');
      }
    },
  );

  it('refuses a change once the check-in is completed', async () => {
    const { orderId } = await newOrder();
    const otherCustomer = await newCustomer('Signed');
    await tenant.prisma.workshopCheckIn.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_order_id: orderId,
        status: 'COMPLETED',
        completed_at: new Date(),
      },
    });

    expect((await status(orderId)).body.block).toBe('SIGNED');
    const res = await patch(orderId, { customerId: otherCustomer.id }).expect(
      409,
    );
    expect(res.body.code).toBe('WORKSHOP_ORDER_PARTY_SIGNED');
  });

  it('refuses a change once a repair order is signed (AUT-4909)', async () => {
    const { orderId } = await newOrder();
    const otherCustomer = await newCustomer('RepairOrder');
    await tenant.prisma.workshopRepairOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_order_id: orderId,
        status: 'SIGNED',
        channel: 'TABLET',
        locale: 'de',
        price_mode: 'BY_EFFORT',
        snapshot_json: {},
        content_sha256: '0'.repeat(64),
        pdf: new Uint8Array([1]),
        pdf_sha256: '0'.repeat(64),
        signed_by_name: 'Synthetic Signer',
        signed_at: new Date(),
      },
    });

    expect((await status(orderId)).body.block).toBe('SIGNED');
    await patch(orderId, { customerId: otherCustomer.id }).expect(409);
  });

  it('refuses a change once an invoice draft exists', async () => {
    const { orderId } = await newOrder();
    const otherCustomer = await newCustomer('Draft');
    const task = await tenant.prisma.workshopTask.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, workshop_order_id: orderId },
    });
    await tenant.prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_id: task.id,
        type: 'LABOR',
        item_no: 'AZ-1',
        description: 'Work',
        quantity: 1,
        unit_price: 50,
      },
    });
    await tenant.prisma.workshopTask.updateMany({
      where: { id: task.id, tenant_id: tenant.tenantId },
      data: { status: 'DONE' },
    });
    await tenant.prisma.workshopOrder.updateMany({
      where: { id: orderId, tenant_id: tenant.tenantId },
      data: { status: 'COMPLETED' },
    });
    await http()
      .post(`/api/workshop/orders/${orderId}/create-invoice`)
      .set('Authorization', auth())
      .send({})
      .expect(201);

    expect((await status(orderId)).body.block).toBe('INVOICE');
    const res = await patch(orderId, { customerId: otherCustomer.id }).expect(
      409,
    );
    expect(res.body.code).toBe('WORKSHOP_ORDER_PARTY_INVOICE');
  });

  it('does not find a customer or vehicle of another tenant', async () => {
    const { orderId, customer, vehicle } = await newOrder();
    const other = await createE2eTenant(app, basePrisma, 'aut4030-other');
    try {
      const foreignCustomer = await other.prisma.customer.create({
        data: {
          tenant_id: other.tenantId,
          first_name: 'Synthetic',
          last_name: 'Foreign',
          address_street: 'Teststraße 1',
          address_zip: '1010',
          address_city: 'Wien',
        },
      });
      const foreignVehicle = await other.prisma.vehicle.create({
        data: {
          tenant_id: other.tenantId,
          make: 'Synthetic',
          model: 'Car',
          year: 2020,
          plate: 'W-FREMD-1',
          vin: 'AUT4030FOREIGN001',
        },
      });

      await patch(orderId, { customerId: foreignCustomer.id }).expect(400);
      await patch(orderId, { vehicleId: foreignVehicle.id }).expect(404);
      // A picked payer stays, so the new customer must be checked on its own.
      const payer = await newCustomer('Payer');
      await patch(orderId, { billToCustomerId: payer.id }).expect(200);
      await patch(orderId, { customerId: foreignCustomer.id }).expect(400);

      expect(
        await tenant.prisma.workshopOrder.findFirstOrThrow({
          where: { id: orderId, tenant_id: tenant.tenantId },
          select: { customer_id: true, vehicle_id: true },
        }),
      ).toEqual({ customer_id: customer.id, vehicle_id: vehicle.id });
    } finally {
      await cleanupTestTenantGraph(basePrisma, other.tenantId);
    }
  });

  it('keeps the vehicle once a §57a result was recorded for the order', async () => {
    const { orderId, vehicle } = await newOrder();
    const otherVehicle = await newVehicle('W-57A');
    const task = await tenant.prisma.workshopTask.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, workshop_order_id: orderId },
    });
    await tenant.prisma.vehicleInspectionRecord.create({
      data: {
        tenant_id: tenant.tenantId,
        vehicle_id: vehicle.id,
        workshop_task_id: task.id,
        inspection_type: 'PICKERL_57A',
        inspected_on: new Date(),
        plaketten_valid_until_year: new Date().getUTCFullYear() + 1,
        plaketten_valid_until_month: 6,
      },
    });

    expect((await status(orderId)).body.vehicleBlocked).toBe(true);
    const res = await patch(orderId, { vehicleId: otherVehicle.id }).expect(
      409,
    );
    expect(res.body.code).toBe('WORKSHOP_ORDER_VEHICLE_HAS_RECORDS');
  });

  it('moves open callbacks of the order to the corrected customer', async () => {
    const { orderId, customer } = await newOrder();
    const otherCustomer = await newCustomer('Callback');
    const task = await tenant.prisma.staffTask.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        kind: 'CALLBACK',
        text: 'Call back',
        due_on: new Date(),
        assignee_role: 'ADMIN',
        workshop_order_id: orderId,
        customer_id: customer.id,
      },
    });

    await patch(orderId, { customerId: otherCustomer.id }).expect(200);

    expect(
      await tenant.prisma.staffTask.findFirstOrThrow({
        where: { id: task.id, tenant_id: tenant.tenantId },
        select: { customer_id: true },
      }),
    ).toEqual({ customer_id: otherCustomer.id });
  });

  it('does not bring back the old payer when the intake is taken back', async () => {
    const leasing = await newCustomer('Leasing');
    const customer = await newCustomer('Leased');
    await tenant.prisma.customer.updateMany({
      where: { id: customer.id, tenant_id: tenant.tenantId },
      data: { default_bill_to_customer_id: leasing.id },
    });
    const otherCustomer = await newCustomer('Private');
    const vehicle = await newVehicle('W-UNDO');
    const start = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    const appointment = await tenant.prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: `WO-AUT4030-${++seq}`,
        status: 'SCHEDULED',
        customer_id: customer.id,
        bill_to_customer_id: leasing.id,
        vehicle_id: vehicle.id,
        scheduled_start_at: start,
        scheduled_end_at: new Date(start.getTime() + 60 * 60 * 1000),
      },
    });
    await http()
      .post('/api/workshop/orders')
      .set('Authorization', auth())
      .send({
        customerId: customer.id,
        vehicleId: vehicle.id,
        scheduledOrderId: appointment.id,
        odometer: 5000,
        fuelLevel: 50,
      })
      .expect(201);

    await patch(appointment.id, { customerId: otherCustomer.id }).expect(200);
    const res = await http()
      .post(`/api/workshop/orders/${appointment.id}/intake-undo`)
      .set('Authorization', auth())
      .send({})
      .expect(200);

    expect(res.body).toMatchObject({
      status: 'SCHEDULED',
      customer_id: otherCustomer.id,
      bill_to_customer_id: null,
    });
  });

  it('answers 403 for a mechanic on the status and on the change', async () => {
    const { orderId } = await newOrder();
    const otherVehicle = await newVehicle('W-TEC');
    const uid = `aut4030-tech-${tenant.tenantId}`;
    const email = `tech-${tenant.tenantId}@test.local`;
    const user = await tenant.prisma.user.create({
      data: { firebaseUid: uid, email, active_tenant_id: tenant.tenantId },
    });
    await seedTestTenantMember(basePrisma, {
      tenantId: tenant.tenantId,
      userId: user.id,
      role: 'TECH',
    });
    await tenant.prisma.siteMembership.create({
      data: { tenant_id: tenant.tenantId, user_id: user.id, site_id: siteId },
    });
    const token = app.get(AuthService).createTestToken({
      sub: uid,
      email,
      tenantId: tenant.tenantId,
      role: 'TECH',
    });

    await http()
      .get(`/api/workshop/orders/${orderId}/party-change`)
      .set('Authorization', `Bearer ${token}`)
      .expect(403);
    await http()
      .patch(`/api/workshop/orders/${orderId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ vehicleId: otherVehicle.id })
      .expect(403);
  });

  it('refuses other fields in the same request', async () => {
    const { orderId } = await newOrder();
    const otherVehicle = await newVehicle('W-MIX');
    const res = await patch(orderId, {
      vehicleId: otherVehicle.id,
      notes: 'x',
    }).expect(400);
    expect(res.body.code).toBe('WORKSHOP_ORDER_PARTY_SEPARATE');
  });
});
