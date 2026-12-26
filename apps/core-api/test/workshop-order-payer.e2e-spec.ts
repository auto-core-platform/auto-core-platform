import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { TenantMemberRole, VehiclePartyRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { viennaIsoDay } from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Payer stored on the car (AUT-4623, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let auth: AuthService;
  let tenantId: string;
  let siteId: string;
  let adminToken: string;
  let techToken: string;

  const today = viennaIsoDay(new Date());
  const daysFromToday = (days: number) =>
    new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000)
      .toISOString()
      .slice(0, 10);

  const api = () => request(app.getHttpServer());
  const asAdmin = (req: request.Test) =>
    req.set('Authorization', `Bearer ${adminToken}`);

  async function createCustomer(
    name: string,
    extra: Record<string, unknown> = {},
  ) {
    const res = await asAdmin(api().post('/api/customers'))
      .send({
        first_name: name,
        last_name: 'Fixture',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        ...extra,
      })
      .expect(201);
    return res.body.id as string;
  }

  async function createVehicle(customerId: string) {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        vin: `VIN-${randomUUID()}`,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        customer_id: customerId,
      },
    });
    return vehicle.id;
  }

  async function storePayer(
    vehicleId: string,
    customerId: string,
    role: VehiclePartyRole,
    validTo?: string,
  ) {
    await asAdmin(api().post(`/api/vehicles/${vehicleId}/parties`))
      .send({
        customer_id: customerId,
        role,
        valid_from: daysFromToday(-365),
        valid_to: validTo,
      })
      .expect(201);
  }

  async function createOrder(
    customerId: string,
    vehicleId: string,
    extra: Record<string, unknown> = {},
  ) {
    const res = await asAdmin(api().post('/api/workshop/orders'))
      .send({
        customerId,
        vehicleId,
        odometer: 1000,
        fuelLevel: 50,
        ...extra,
      })
      .expect(201);
    return res.body as {
      id: string;
      bill_to_customer_id: string | null;
      bill_to_source: string;
    };
  }

  /** A car may have only one live order, so a finished one steps aside for the next. */
  async function closeOrder(orderId: string) {
    await prisma.workshopOrder.updateMany({
      where: { id: orderId, tenant_id: tenantId },
      data: { status: 'CANCELLED' },
    });
  }

  const proposal = (vehicleId: string, customerId: string) =>
    api().get(
      `/api/workshop/payer-proposal?vehicleId=${vehicleId}&customerId=${customerId}`,
    );

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    auth = app.get(AuthService);
    const tenant = await createTestTenant(basePrisma, 'aut-4623');
    tenantId = tenant.tenantId;
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    adminToken = auth.createTestToken({
      sub: tenant.firebaseUid,
      email: tenant.email,
      tenantId,
      role: 'ADMIN',
    });
    const role: TenantMemberRole = 'TECH';
    const uid = `payer-tech-${tenantId}`;
    const email = `tech-${tenantId}@test.local`;
    const user = await prisma.user.create({
      data: {
        firebaseUid: uid,
        email,
        active_tenant_id: tenantId,
        active_site_id: siteId,
      },
    });
    await seedTestTenantMember(basePrisma, { tenantId, userId: user.id, role });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: user.id,
        site_id: siteId,
        is_active: true,
      },
    });
    techToken = auth.createTestToken({ sub: uid, email, tenantId, role });
  });

  afterAll(async () => {
    if (basePrisma && tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    if (app) await teardownTestApp(app);
  });

  it('bills the leasing company of the car, and again after one order the driver paid', async () => {
    const leasing = await createCustomer('Leasing');
    const ownDefault = await createCustomer('Default Payer');
    const driver = await createCustomer('Driver', {
      default_bill_to_customer_id: ownDefault,
    });
    const car = await createVehicle(driver);
    await storePayer(car, leasing, 'LEASING');

    const offered = await asAdmin(proposal(car, driver)).expect(200);
    expect(offered.body).toMatchObject({
      proposed_customer_id: leasing,
      source: 'VEHICLE',
      vehicle_payer: { customer_id: leasing, role: 'LEASING' },
      customer_default: { customer_id: ownDefault },
      expired: null,
    });

    const first = await createOrder(driver, car);
    expect(first).toMatchObject({
      bill_to_customer_id: leasing,
      bill_to_source: 'VEHICLE',
    });
    await closeOrder(first.id);

    const paidByDriver = await createOrder(driver, car, {
      billToCustomerId: null,
    });
    expect(paidByDriver).toMatchObject({
      bill_to_customer_id: null,
      bill_to_source: 'EXPLICIT',
    });
    await closeOrder(paidByDriver.id);

    expect(await createOrder(driver, car)).toMatchObject({
      bill_to_customer_id: leasing,
      bill_to_source: 'VEHICLE',
    });
  });

  it('keeps or replaces the payer of an appointment taken over at reception', async () => {
    const leasing = await createCustomer('Appointment Leasing');
    const driver = await createCustomer('Appointment Driver');
    const car = await createVehicle(driver);
    await storePayer(car, leasing, 'LEASING');
    const startAt = new Date(Date.now() + 3_600_000);
    const book = () =>
      createOrder(driver, car, {
        status: 'SCHEDULED',
        scheduledStartAt: startAt.toISOString(),
        scheduledEndAt: new Date(startAt.getTime() + 3_600_000).toISOString(),
        billToCustomerId: null,
      });

    const kept = await book();
    const takenOver = await createOrder(driver, car, {
      scheduledOrderId: kept.id,
    });
    expect(takenOver).toMatchObject({
      id: kept.id,
      bill_to_customer_id: null,
    });
    expect(takenOver).not.toHaveProperty('bill_to_source');
    await closeOrder(kept.id);

    const replaced = await book();
    expect(
      await createOrder(driver, car, {
        scheduledOrderId: replaced.id,
        billToCustomerId: leasing,
      }),
    ).toMatchObject({
      id: replaced.id,
      bill_to_customer_id: leasing,
      bill_to_source: 'EXPLICIT',
    });
  });

  it('does not use a lease that ended yesterday and names it', async () => {
    const leasing = await createCustomer('Ended Leasing');
    const driver = await createCustomer('Ended Driver');
    const car = await createVehicle(driver);
    await storePayer(car, leasing, 'LEASING', daysFromToday(-1));

    const offered = await asAdmin(proposal(car, driver)).expect(200);
    expect(offered.body).toMatchObject({
      proposed_customer_id: null,
      vehicle_payer: null,
      expired: { role: 'LEASING', valid_to: daysFromToday(-1) },
    });
    expect(await createOrder(driver, car)).toMatchObject({
      bill_to_customer_id: null,
      bill_to_source: 'CUSTOMER',
    });
  });

  it('keeps the customer default for a car without a payer', async () => {
    const payer = await createCustomer('Plain Payer');
    const driver = await createCustomer('Plain Driver', {
      default_bill_to_customer_id: payer,
    });
    const car = await createVehicle(driver);

    const offered = await asAdmin(proposal(car, driver)).expect(200);
    expect(offered.body).toMatchObject({
      proposed_customer_id: payer,
      source: 'CUSTOMER_DEFAULT',
      vehicle_payer: null,
      expired: null,
    });
    expect(await createOrder(driver, car)).toMatchObject({
      bill_to_customer_id: payer,
      bill_to_source: 'CUSTOMER_DEFAULT',
    });
  });

  it('changes the car for all future orders only on request and leaves open orders', async () => {
    const leasing = await createCustomer('Future Leasing');
    const fleet = await createCustomer('Future Fleet');
    const driver = await createCustomer('Future Driver');
    const car = await createVehicle(driver);
    await storePayer(car, leasing, 'LEASING');
    const open = await createOrder(driver, car);

    const setPayer = (customerId: string) =>
      asAdmin(api().put(`/api/vehicles/${car}/parties/payer`))
        .send({ customer_id: customerId })
        .expect(200);
    await setPayer(driver);
    // Changed again the same day: the party that started today is re-pointed.
    await setPayer(fleet);

    const offered = await asAdmin(proposal(car, driver)).expect(200);
    expect(offered.body.proposed_customer_id).toBe(fleet);
    const parties = await prisma.vehicleParty.findMany({
      where: { tenant_id: tenantId, vehicle_id: car },
      orderBy: { role: 'asc' },
    });
    expect(parties.map((party) => [party.role, party.customer_id])).toEqual([
      ['BILL_TO', fleet],
      ['LEASING', leasing],
    ]);
    const stored = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: open.id, tenant_id: tenantId },
    });
    expect(stored.bill_to_customer_id).toBe(leasing);
  });

  it('says what a company payer lacks, in the proposal and on the order', async () => {
    const company = await createCustomer('Company', {
      type: 'COMPANY',
      company_name: 'Synthetic Fleet GmbH',
    });
    const driver = await createCustomer('Company Driver');
    const car = await createVehicle(driver);
    await storePayer(car, company, 'BILL_TO');

    const offered = await asAdmin(proposal(car, driver)).expect(200);
    expect(offered.body.vehicle_payer).toMatchObject({
      name: 'Synthetic Fleet GmbH',
      missing_fields: ['vat_id'],
    });
    const order = await createOrder(driver, car);
    const detail = await asAdmin(
      api().get(`/api/workshop/orders/${order.id}`),
    ).expect(200);
    expect(detail.body.bill_to_customer).toMatchObject({
      address_city: 'Wien',
      vat_id: null,
    });
  });

  it('refuses the proposal and the change to a technician', async () => {
    const driver = await createCustomer('Role Driver');
    const car = await createVehicle(driver);

    await proposal(car, driver)
      .set('Authorization', `Bearer ${techToken}`)
      .expect(403);
    await api()
      .put(`/api/vehicles/${car}/parties/payer`)
      .set('Authorization', `Bearer ${techToken}`)
      .send({ customer_id: driver })
      .expect(403);
  });

  it('answers 404 for an unknown vehicle', async () => {
    const driver = await createCustomer('Missing Car');
    await asAdmin(proposal(randomUUID(), driver)).expect(404);
  });
});
