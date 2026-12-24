import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { testTyreSetNumber } from './tyre-set-number-fixture.js';

/** AUT-4161: a set of the previous owner is warned about, handed out only on confirmation, and reassignable. */
describe('Tyre set owner after a holder change (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let db: PrismaService;
  let token: string;
  let otherToken: string;
  let tenantId: string;
  let firebaseUid: string;
  let siteId: string;
  let rackId: string;
  let sellerId: string;
  let buyerId: string;
  let strangerId: string;
  let vehicleId: string;
  let orderId: string;

  // Appointment day three days ahead, derived from the clock the app runs on.
  const appointment = new Date(Date.now() + 3 * 86_400_000);
  const DAY = appointment.toISOString().slice(0, 10);

  const http = () => request(app.getHttpServer());
  const bearer = (value = token) => ({ Authorization: `Bearer ${value}` });

  const createSet = async (customerId = sellerId) =>
    (
      await db.tyreSet.create({
        data: {
          number: testTyreSetNumber(),
          tenant_id: tenantId,
          customer_id: customerId,
          vehicle_id: vehicleId,
          site_id: siteId,
          location_id: rackId,
          label: 'Winter',
          season: 'WINTER',
          status: 'IN_STORAGE',
        },
      })
    ).id;

  const checkOut = (id: string, body: Record<string, unknown>) =>
    http().post(`/api/tyre-sets/${id}/check-out`).set(bearer()).send(body);
  const patch = (id: string, body: Record<string, unknown>, value = token) =>
    http().patch(`/api/tyre-sets/${id}`).set(bearer(value)).send(body);
  const prepareRow = async (setId: string) => {
    const res = await http()
      .get('/api/tyre-sets/prepare')
      .query({ date: DAY })
      .set(bearer())
      .expect(200);
    return res.body.items.find(
      (item: { tyreSetId: string }) => item.tyreSetId === setId,
    );
  };
  const setRole = (role: 'OWNER' | 'TECH') =>
    db.tenantMember.updateMany({
      where: { user: { firebaseUid }, tenant_id: tenantId },
      data: { role },
    });

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const tenant = await createTestTenant(prisma, 'tyre-owner');
    tenantId = tenant.tenantId;
    firebaseUid = tenant.firebaseUid;
    db = createTenantAwarePrisma(prisma, tenantId);
    token = createTestAuthToken(app.get(AuthService), tenant);
    otherToken = createTestAuthToken(
      app.get(AuthService),
      await createTestTenant(prisma, 'tyre-owner-b'),
    );
    siteId = (
      await db.site.findFirstOrThrow({
        where: { tenant_id: tenantId, code: 'MAIN' },
      })
    ).id;
    const customer = async (first_name: string) =>
      (
        await db.customer.create({
          data: {
            tenant_id: tenantId,
            first_name,
            last_name: 'Test',
            type: 'PRIVATE',
          },
        })
      ).id;
    sellerId = await customer('Seller');
    buyerId = await customer('Buyer');
    strangerId = await customer('Stranger');
    vehicleId = (
      await db.vehicle.create({
        data: {
          tenant_id: tenantId,
          customer_id: buyerId,
          make: 'VW',
          model: 'Golf',
          year: 2020,
          plate: 'W-OWN-1',
          inventory_role: 'CUSTOMER',
        },
      })
    ).id;
    rackId = (
      await db.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: 'OWN-RACK',
          name: 'Tyre rack',
          type: 'customer_storage',
        },
      })
    ).id;
    orderId = (
      await db.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          order_number: `OWN-${Date.now()}`,
          status: 'SCHEDULED',
          customer_id: buyerId,
          vehicle_id: vehicleId,
          odometer: 1000,
          fuel_level: 50,
          scheduled_start_at: new Date(`${DAY}T11:00:00.000Z`),
        },
      })
    ).id;
    await db.tyreStorageSettings.upsert({
      where: { tenant_id: tenantId },
      create: { tenant_id: tenantId, tyre_prepare_list_enabled: true },
      update: { tyre_prepare_list_enabled: true },
    });
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenantId);
    await teardownTestApp(app);
  });

  it('names the previous owner on the prepare list, and omits the name for a role without customer.read', async () => {
    const foreign = await createSet();
    const own = await createSet(buyerId);

    expect((await prepareRow(foreign)).otherOwner).toEqual({
      previousOwner: true,
      name: 'Seller Test',
    });
    expect((await prepareRow(own)).otherOwner).toBeUndefined();

    await setRole('TECH');
    try {
      const row = await prepareRow(foreign);
      expect(row.otherOwner).toEqual({ previousOwner: true });
      expect(JSON.stringify(row)).not.toContain('Seller');
      expect(JSON.stringify(row)).not.toMatch(/@|\+43|phone|email/i);
    } finally {
      await setRole('OWNER');
    }
  });

  it('hands a set of another customer out only with an explicit confirmation', async () => {
    const id = await createSet();

    const refused = await checkOut(id, { workshopOrderId: orderId }).expect(
      422,
    );
    expect(refused.body.code).toBe('TYRE_SET_OTHER_OWNER');
    // Without an order the holder of the vehicle is the reference.
    await checkOut(id, {}).expect(422);
    expect(
      (
        await db.tyreSet.findFirstOrThrow({
          where: { id, tenant_id: tenantId },
        })
      ).status,
    ).toBe('IN_STORAGE');

    await checkOut(id, {
      workshopOrderId: orderId,
      confirmOtherOwner: true,
    }).expect(200);
  });

  it('reassigns the set to the new holder and names both in the history', async () => {
    const id = await createSet();

    const res = await patch(id, { customerId: buyerId }).expect(200);
    expect(res.body).toMatchObject({ customerId: buyerId, otherHolder: false });
    expect(res.body.events[0]).toMatchObject({
      eventType: 'OWNER_CHANGED',
      previousOwnerName: 'Seller Test',
      newOwnerName: 'Buyer Test',
    });
    await setRole('TECH');
    try {
      const read = await http()
        .get(`/api/tyre-sets/${id}`)
        .set(bearer())
        .expect(200);
      const change = read.body.events.find(
        (event: { eventType: string }) => event.eventType === 'OWNER_CHANGED',
      );
      expect(change).toBeDefined();
      expect(change).not.toHaveProperty('previousOwnerName');
      expect(change).not.toHaveProperty('newOwnerName');
      expect(JSON.stringify(read.body)).not.toMatch(/Seller|Buyer/);
    } finally {
      await setRole('OWNER');
    }
    await checkOut(id, { workshopOrderId: orderId }).expect(200);
  });

  it('refuses a customer who does not hold the linked vehicle, an unknown customer, TECH and another tenant', async () => {
    const id = await createSet();

    const mismatch = await patch(id, { customerId: strangerId }).expect(422);
    expect(mismatch.body.code).toBe('TYRE_SET_VEHICLE_CUSTOMER_MISMATCH');
    await patch(id, {
      customerId: '00000000-0000-4000-8000-000000000000',
    }).expect(404);
    await patch(id, { customerId: null }).expect(400);
    await patch(id, { customerId: buyerId }, otherToken).expect(404);
    await setRole('TECH');
    try {
      await patch(id, { customerId: buyerId }).expect(403);
    } finally {
      await setRole('OWNER');
    }
    expect(
      (
        await db.tyreSet.findFirstOrThrow({
          where: { id, tenant_id: tenantId },
        })
      ).customer_id,
    ).toBe(sellerId);
  });
});
