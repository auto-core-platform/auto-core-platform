import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestEmployee,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { seedPickerlInspectionTemplate } from '../src/prisma/fixtures/pickerl-inspection-template.fixture.js';

declare global {
  var __regIntakeBytes: (id: string) => Buffer;
}

describe('Workshop Intake Module (e2e)', () => {
  let app: INestApplication;
  let authToken: string;
  let techAuthToken: string;
  let basePrisma: PrismaService;
  let prisma: PrismaService;

  const registerPoster =
    (body: Record<string, unknown>) => (extra: Record<string, unknown>) =>
      request(app.getHttpServer())
        .post('/api/workshop/register')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ ...body, ...extra });
  let customerId: string;
  let vehicleId: string;
  let tenantId: string;
  let pickerlVehicleId: string;
  let techEmployeeId: string;
  let siteId: string;
  let bayId: string;
  let inactiveBayId: string;
  let foreignBayId: string;
  let foreignTenantId: string;
  let inactiveMechanicId: string;
  let advisorId: string;
  let fixtureOrderId: string;

  it('rejects Pickerl order creation when Pickerl is unavailable', async () => {
    await prisma.legalEntity.updateMany({
      where: { tenant_id: tenantId },
      data: { country_iso: 'DE' },
    });
    try {
      const res = await request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          customerId,
          vehicleId: pickerlVehicleId,
          odometer: 18000,
          fuelLevel: 50,
          createPickerlTask: true,
        });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('CAPABILITY_UNAVAILABLE');
    } finally {
      await prisma.legalEntity.updateMany({
        where: { tenant_id: tenantId },
        data: { country_iso: 'AT' },
      });
    }
  });

  beforeAll(async () => {
    app = await createE2eApp();

    basePrisma = app.get(PrismaService);
    const testTenant = await createTestTenant(basePrisma, 'workshop-intake');
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), testTenant);
    const techIdentity = {
      firebaseUid: `e2e-tech-${tenantId}`,
      email: `e2e-tech-${tenantId}@example.com`,
      tenantId,
      role: 'TECH' as const,
    };
    techAuthToken = createTestAuthToken(app.get(AuthService), techIdentity);
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const techUser = await prisma.user.create({
      data: {
        firebaseUid: techIdentity.firebaseUid,
        email: techIdentity.email,
        active_tenant_id: tenantId,
        active_site_id: siteId,
        memberships: {
          create: { tenant_id: tenantId, role: 'TECH', is_active: true },
        },
      },
      select: { id: true },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: techUser.id,
        site_id: siteId,
        is_active: true,
      },
    });
    const techEmployee = await seedTestEmployee(prisma, {
      tenantId,
      name: 'E2E Technician',
      role: 'MECHANIC',
      userId: techUser.id,
    });
    techEmployeeId = techEmployee.id;

    const bay = await prisma.bay.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        name: `Intake Bay ${Date.now()}`,
        is_active: true,
        sort_order: 1,
      },
    });
    bayId = bay.id;
    const retiredBay = await prisma.bay.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        name: `Retired Bay ${Date.now()}`,
        is_active: false,
        sort_order: 2,
      },
    });
    inactiveBayId = retiredBay.id;
    inactiveMechanicId = (
      await seedTestEmployee(prisma, {
        tenantId,
        name: 'Off-duty Mechanic',
        role: 'MECHANIC',
        isActive: false,
      })
    ).id;
    advisorId = (
      await seedTestEmployee(prisma, {
        tenantId,
        name: 'Service Advisor',
        role: 'SERVICE_ADVISOR',
      })
    ).id;

    const foreignTenant = await createTestTenant(
      basePrisma,
      'workshop-intake-foreign',
    );
    foreignTenantId = foreignTenant.tenantId;
    const foreignPrisma = createTenantAwarePrisma(basePrisma, foreignTenantId);
    const foreignSiteId = await resolveTestMainSiteId(
      basePrisma,
      foreignTenantId,
    );
    foreignBayId = (
      await foreignPrisma.bay.create({
        data: {
          tenant_id: foreignTenantId,
          site_id: foreignSiteId,
          name: 'Foreign Bay',
          is_active: true,
          sort_order: 1,
        },
      })
    ).id;

    const customer = await prisma.customer.create({
      data: {
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        tenant_id: tenantId,
        first_name: 'Workshop',
        last_name: 'Tester',
        email: 'workshop@test.com',
        phone: '+43 660 000000',
        type: 'PRIVATE',
      },
    });
    customerId = customer.id;

    const fixtureVehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'Skoda',
        model: 'Fabia',
        year: 2018,
        vin: `VIN-ASSIGN-FIX-${Date.now()}`,
      },
    });
    fixtureOrderId = (
      await prisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          order_number: `WO-E2E-ASSIGN-${Date.now()}`,
          customer_id: customerId,
          vehicle_id: fixtureVehicle.id,
          odometer: 100,
          fuel_level: 10,
          status: 'INTAKE',
        },
      })
    ).id;

    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'Toyota',
        model: 'Corolla',
        year: 2020,
        vin: 'TESTVIN123456789',
        plate: 'W-1234AB',
      },
    });
    vehicleId = vehicle.id;
    const pickerlVehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'Toyota',
        model: 'Yaris',
        year: 2021,
        vin: 'PICKERLVIN1234567',
        plate: 'W-57A123',
        first_registration_date: new Date('2021-05-01T00:00:00.000Z'),
      },
    });
    pickerlVehicleId = pickerlVehicle.id;
    await seedPickerlInspectionTemplate(prisma, tenantId);
  });

  afterAll(async () => {
    if (foreignTenantId) {
      await cleanupTestTenantGraph(basePrisma, foreignTenantId);
    }
    if (tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  let spareVehicleSeq = 0;

  async function createSpareVehicle(label: string): Promise<string> {
    spareVehicleSeq += 1;
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'Skoda',
        model: 'Fabia',
        year: 2018,
        vin: `VIN-ASSIGN-${label}-${Date.now()}-${spareVehicleSeq}`,
      },
      select: { id: true },
    });
    return vehicle.id;
  }

  it('/api/workshop/orders/:id (PATCH) - a role without workshop.order.update cannot set the pickup promise', async () => {
    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${fixtureOrderId}`)
      .set('Authorization', `Bearer ${techAuthToken}`)
      .send({
        pickupPromisedAt: new Date(
          Date.now() + 24 * 60 * 60 * 1000,
        ).toISOString(),
      })
      .expect(403);

    const order = await prisma.workshopOrder.findFirst({
      where: { id: fixtureOrderId, tenant_id: tenantId },
    });
    expect(order?.pickup_promised_at).toBeNull();
  });

  it('/api/workshop/search (GET) - should find vehicle by VIN', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/workshop/search?q=TESTVIN')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(res.body.data.vehicles).toBeDefined();
    expect(res.body.data.vehicles.length).toBeGreaterThan(0);
    expect(res.body.data.vehicles[0].vin).toBe('TESTVIN123456789');
  });

  it('/api/workshop/search (GET) - omitted q returns 200 like empty q, never 500', async () => {
    const omitted = await request(app.getHttpServer())
      .get('/api/workshop/search')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    const empty = await request(app.getHttpServer())
      .get('/api/workshop/search?q=')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(omitted.body.data.vehicles).toBeDefined();
    expect(omitted.body.data.customers).toBeDefined();
    expect(omitted.body.data.total).toBe(empty.body.data.total);
  });

  it('/api/workshop/search (GET) - ?q=QA keeps returning 200', async () => {
    await request(app.getHttpServer())
      .get('/api/workshop/search?q=QA')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
  });

  it('/api/workshop/search (GET) - TECH without q still gets 403', async () => {
    await request(app.getHttpServer())
      .get('/api/workshop/search')
      .set('Authorization', `Bearer ${techAuthToken}`)
      .expect(403);
  });

  it('/api/workshop/orders (POST) - should create workshop order', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId,
        odometer: 50000,
        fuelLevel: 75,
        notes: 'Check engine light',
      })
      .expect(201);

    expect(res.body.id).toBeDefined();
    expect(res.body.order_number).toMatch(/^WO-\d{4}-\d+$/);
    expect(res.body.status).toBe('INTAKE');
    expect(res.body.odometer).toBe(50000);
  });

  it('/api/workshop/orders (POST) - should validate fuel level', async () => {
    await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId,
        odometer: 50000,
        fuelLevel: 101, // Invalid
        notes: 'Check engine light',
      })
      .expect(400);
  });

  it('/api/workshop/orders (POST) - AUT-2479: rejects a customer with an incomplete invoice identity and creates no order', async () => {
    const incomplete = [
      {
        label: 'no address',
        data: { first_name: 'Pilot', last_name: 'Customer' },
        missing: ['address_street', 'address_zip', 'address_city'],
      },
      {
        label: 'only a first name',
        data: {
          first_name: 'Pilot',
          last_name: '',
          address_street: 'Teststraße 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
        },
        missing: ['last_name'],
      },
      {
        label: 'a company without company name',
        data: {
          type: 'COMPANY' as const,
          first_name: '',
          last_name: 'Customer',
          company_name: '',
          address_street: 'Teststraße 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
        },
        missing: ['company_name'],
      },
    ];
    for (const entry of incomplete) {
      const legacy = await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          type: 'PRIVATE',
          ...entry.data,
        },
      });
      const before = await prisma.workshopOrder.count({
        where: { tenant_id: tenantId, customer_id: legacy.id },
      });
      const res = await request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          customerId: legacy.id,
          vehicleId,
          odometer: 50000,
          fuelLevel: 75,
        })
        .expect(422);
      expect(res.body.code).toBe('CUSTOMER_IDENTITY_INCOMPLETE');
      expect(res.body.missingFields).toEqual(entry.missing);
      expect(
        await prisma.workshopOrder.count({
          where: { tenant_id: tenantId, customer_id: legacy.id },
        }),
      ).toBe(before);
    }
  });

  it.each([
    ['no address', { first_name: 'Pilot', last_name: 'Customer' }],
    ['only one name', { first_name: 'Pilot', last_name: '' }],
  ])(
    '/api/customers - AUT-2479: a legacy customer with %s stays readable and keeps editable notes',
    async (_label, names) => {
      const legacy = await prisma.customer.create({
        data: { tenant_id: tenantId, type: 'PRIVATE', ...names },
      });
      await request(app.getHttpServer())
        .get(`/api/customers/${legacy.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      const created = await request(app.getHttpServer())
        .post(`/api/customers/${legacy.id}/notes`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ body: 'Legacy note' })
        .expect(201);
      const list = await request(app.getHttpServer())
        .get(`/api/customers/${legacy.id}/notes`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(list.body.data.map((note: { id: string }) => note.id)).toContain(
        created.body.id,
      );
    },
  );

  it('/api/customers (POST) - AUT-2479: a private customer needs both names', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/customers')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ type: 'PRIVATE', first_name: 'Pilot', last_name: ' ' })
      .expect(400);
    expect(res.body.code).toBe('CUSTOMER_NAME_REQUIRED');
    expect(res.body.field_issues).toEqual([
      { field: 'last_name', code: 'blank' },
    ]);
  });

  it('stores the mechanic on an INTAKE order created with mechanicId', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: await createSpareVehicle('mechanic'),
        odometer: 42000,
        fuelLevel: 60,
        mechanicId: techEmployeeId,
      })
      .expect(201);

    expect(res.body.mechanic_id).toBe(techEmployeeId);
  });

  it('stores the bay on an INTAKE order created with bayId', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: await createSpareVehicle('bay'),
        odometer: 42000,
        fuelLevel: 60,
        bayId,
      })
      .expect(201);

    expect(res.body.bay_id).toBe(bayId);
  });

  const rejectedCreateResources = [
    {
      label: 'inactive mechanic',
      field: 'mechanicId',
      expected: 404,
      resourceId: () => inactiveMechanicId,
    },
    {
      label: 'non-mechanic employee',
      field: 'mechanicId',
      expected: 422,
      resourceId: () => advisorId,
    },
    {
      label: 'foreign bay',
      field: 'bayId',
      expected: 404,
      resourceId: () => foreignBayId,
    },
    {
      label: 'inactive bay',
      field: 'bayId',
      expected: 404,
      resourceId: () => inactiveBayId,
    },
  ] as const;

  it.each(rejectedCreateResources)(
    'rejects an INTAKE create with the $label by the same status as board assign and creates no order',
    async ({
      field,
      expected,
      resourceId,
    }: (typeof rejectedCreateResources)[number]) => {
      const id = resourceId();
      const assign = await request(app.getHttpServer())
        .patch('/api/workshop/board/assign')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ orderId: fixtureOrderId, [field]: id });
      expect(assign.status).toBe(expected);

      const spareVehicleId = await createSpareVehicle(field);
      const create = await request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          customerId,
          vehicleId: spareVehicleId,
          odometer: 30000,
          fuelLevel: 20,
          [field]: id,
        });
      expect(create.status).toBe(assign.status);
      expect(
        await prisma.workshopOrder.count({
          where: { tenant_id: tenantId, vehicle_id: spareVehicleId },
        }),
      ).toBe(0);
    },
  );

  it('books a §57a appointment as a SCHEDULED order that carries the inspection task (AUT-3662)', async () => {
    const plannedVehicleId = await createSpareVehicle('pickerl-planned');
    const inThreeWeeks = new Date(Date.now() + 21 * 24 * 60 * 60_000);
    inThreeWeeks.setUTCHours(9, 0, 0, 0);

    const res = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: plannedVehicleId,
        status: 'SCHEDULED',
        bayId,
        scheduledStartAt: inThreeWeeks.toISOString(),
        scheduledEndAt: new Date(
          inThreeWeeks.getTime() + 60 * 60_000,
        ).toISOString(),
        createPickerlTask: true,
      })
      .expect(201);

    expect(res.body.status).toBe('SCHEDULED');
    expect(res.body.tasks).toHaveLength(1);
    expect(
      await prisma.workshopInspection.count({
        where: { tenant_id: tenantId, workshop_order_id: res.body.id },
      }),
    ).toBe(1);
  });

  it('adds the §57a task ticked at intake once, on a new order with km and fuel (AUT-3922)', async () => {
    const takenInVehicleId = await createSpareVehicle('pickerl-intake');
    const takeIn = (extra: Record<string, unknown>) =>
      request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          customerId,
          vehicleId: takenInVehicleId,
          createPickerlTask: true,
          pickerlWithIntake: true,
          ...extra,
        });

    await takeIn({}).expect(400);

    const first = await takeIn({ odometer: 18000, fuelLevel: 50 }).expect(201);
    expect(first.body.odometer).toBe(18000);
    expect(first.body.tasks).toHaveLength(1);
    expect(first.body.tasks[0].is_pickerl).toBe(true);

    const second = await takeIn({
      odometer: 18001,
      fuelLevel: 50,
      confirmedOpenOrderIds: [first.body.id],
    }).expect(201);
    expect(second.body.id).not.toBe(first.body.id);
    expect(second.body.tasks).toHaveLength(0);
    expect(
      await prisma.workshopTask.count({
        where: {
          tenant_id: tenantId,
          is_pickerl: true,
          workshop_order: { vehicle_id: takenInVehicleId },
        },
      }),
    ).toBe(1);
  });

  it('creates one §57a order, exposes its checklist, and records Pickerl after completion', async () => {
    await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${techAuthToken}`)
      .send({
        customerId,
        vehicleId: pickerlVehicleId,
        odometer: 18000,
        fuelLevel: 50,
        createPickerlTask: true,
      })
      .expect(403);

    const createOrder = () =>
      request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          customerId,
          vehicleId: pickerlVehicleId,
          odometer: 18000,
          fuelLevel: 50,
          createPickerlTask: true,
        });

    const firstOrder = await createOrder().expect(201);
    const secondOrder = await createOrder().expect(201);
    expect(secondOrder.body.id).toBe(firstOrder.body.id);
    expect(firstOrder.body.tasks).toHaveLength(1);
    expect(firstOrder.body.tasks[0].title).toBe('§57a Begutachtung');

    const dueListWithOpenOrder = await request(app.getHttpServer())
      .get('/api/vehicles/pickerl-due?status=UNKNOWN')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(
      dueListWithOpenOrder.body.data.find(
        (vehicle: { id: string }) => vehicle.id === pickerlVehicleId,
      ),
    ).toEqual(
      expect.objectContaining({
        open_pickerl_order: {
          id: firstOrder.body.id,
          order_number: firstOrder.body.order_number,
          site_id: expect.any(String),
          site_name: expect.any(String),
          is_active_site: true,
          scheduled_start_at: null,
        },
      }),
    );

    const taskId = firstOrder.body.tasks[0].id as string;
    await prisma.workshopTask.updateMany({
      where: { id: taskId, tenant_id: tenantId },
      data: { mechanic_id: techEmployeeId },
    });
    const checklist = await request(app.getHttpServer())
      .get(
        `/api/workshop/orders/${firstOrder.body.id}/tasks/${taskId}/checklist`,
      )
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(checklist.body.title).toContain('§57a Vorbereitung');
    expect(checklist.body.items).toHaveLength(12);

    await request(app.getHttpServer())
      .get(`/api/mechanic/tasks/${taskId}/checklist`)
      .set('Authorization', `Bearer ${techAuthToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/mechanic/tasks/${taskId}/checklist`)
      .set('Authorization', `Bearer ${techAuthToken}`)
      // AUT-3190: completion needs a verdict on every point.
      .send({
        items: checklist.body.items.map((item: { id: string }) => ({
          id: item.id,
          passed: true,
        })),
      })
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${firstOrder.body.id}/tasks/${taskId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ status: 'DONE' })
      .expect(200);

    const dueListAfterOrderCompletion = await request(app.getHttpServer())
      .get('/api/vehicles/pickerl-due?status=UNKNOWN')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(
      dueListAfterOrderCompletion.body.data.find(
        (vehicle: { id: string }) => vehicle.id === pickerlVehicleId,
      ),
    ).toEqual(expect.objectContaining({ open_pickerl_order: null }));

    await request(app.getHttpServer())
      .post(`/api/vehicles/${pickerlVehicleId}/inspection-records`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        inspection_type: 'PICKERL_57A',
        inspected_on: '2026-10-07',
        plaketten_valid_until_year: 2028,
        plaketten_valid_until_month: 10,
      })
      .expect(201);

    const dueList = await request(app.getHttpServer())
      .get('/api/vehicles/pickerl-due?status=OVERDUE')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(
      dueList.body.data.some(
        (vehicle: { id: string }) => vehicle.id === pickerlVehicleId,
      ),
    ).toBe(false);
  });

  it('/api/workshop/register (POST) - should register vehicle using upsert', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/workshop/register')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        vin: 'NEWVXN1234567890A',
        plate: 'NEW-PLATE',
        make: 'Toyota',
        model: 'Corolla',
        year: 2020,
        firstName: 'New',
        addressStreet: 'Teststraße 1',
        addressZip: '1010',
        addressCity: 'Wien',
        lastName: 'User',
        email: 'new@test.com',
      })
      .expect(201);

    expect(res.body.vin).toBe('NEWVXN1234567890A');
  });

  it('/api/workshop/register (POST) - AUT-2148: links the make to the brand master and offers the brand package', async () => {
    const stamp = Date.now();
    const brand = await prisma.brand.create({
      data: {
        tenant_id: tenantId,
        name: `Cupra ${stamp}`,
        normalized_name: `CUPRA${stamp}`,
        isVehicleMake: true,
      },
    });
    await prisma.laborOperation.create({
      data: {
        tenant_id: tenantId,
        code: `INTAKE-BRAND-OP-${stamp}`,
        description: 'Brand package operation',
        standard_aw: 1,
        hourly_rate: 80,
      },
    });
    const packageCode = `INTAKE-BRAND-PKG-${stamp}`;
    await request(app.getHttpServer())
      .post('/api/labor/packages')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        code: packageCode,
        name: 'Cupra Service',
        makeBrandId: brand.id,
        version: {
          validFrom: new Date(Date.now() - 30 * 86_400_000)
            .toISOString()
            .slice(0, 10),
          validTo: null,
          fixedPriceNet: 100,
          items: [
            {
              type: 'LABOR',
              laborOperationCode: `INTAKE-BRAND-OP-${stamp}`,
              description: 'Arbeit',
              quantity: 1,
              unitPrice: 80,
            },
          ],
        },
      })
      .expect(201);

    try {
      const registered = await request(app.getHttpServer())
        .post('/api/workshop/register')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          plate: `CU-${stamp}`.slice(0, 12),
          make: `cupra ${stamp}`,
          model: 'Born',
          year: 2023,
          firstName: 'Brand',
          addressStreet: 'Teststraße 1',
          addressZip: '1010',
          addressCity: 'Wien',
          lastName: 'Link',
          email: `brand-link-${stamp}@test.com`,
        })
        .expect(201);

      const vehicle = await prisma.vehicle.findFirstOrThrow({
        where: { id: registered.body.id, tenant_id: tenantId },
        select: { make_brand_id: true },
      });
      expect(vehicle.make_brand_id).toBe(brand.id);
      const applicable = await request(app.getHttpServer())
        .get(`/api/labor/packages/applicable?vehicleId=${registered.body.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(
        (applicable.body.items as { code: string }[]).map((item) => item.code),
      ).toContain(packageCode);
    } finally {
      // Package items reference the labor operation, which the tenant cleanup deletes.
      await prisma.laborPackage.deleteMany({ where: { code: packageCode } });
    }
  });

  it('/api/workshop/register (POST) - AUT-1946 rejects whitespace-only required fields and creates nothing', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/workshop/register')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        vin: '   ',
        plate: ' ',
        make: ' ',
        model: ' ',
        year: 2026,
        firstName: ' ',
        lastName: ' ',
        addressStreet: ' ',
        addressZip: ' ',
        addressCity: ' ',
        email: 'blank-aut1946@test.com',
      })
      .expect(400);

    expect(res.body.code).toBe('WORKSHOP_REGISTER_VALIDATION_FAILED');
    const issues = res.body.field_issues as { field: string; code: string }[];
    expect(issues.map((i) => i.field).sort()).toEqual(
      [
        'addressCity',
        'addressStreet',
        'addressZip',
        'firstName',
        'lastName',
        'make',
        'model',
        'plate',
        'vin',
      ].sort(),
    );
    expect(
      issues.every((i) => i.code === 'WORKSHOP_REGISTER_FIELD_BLANK'),
    ).toBe(true);
    const created = await prisma.customer.count({
      where: { email: 'blank-aut1946@test.com' },
    });
    expect(created).toBe(0);
  });

  it('/api/workshop/register (POST) - AUT-1947: refuses build year 2099 with 400 and error code', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/workshop/register')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        vin: 'YEAR2099VIN',
        plate: 'YEAR-2099',
        make: 'Opel',
        model: 'Astra',
        year: 2099,
        firstName: 'New',
        addressStreet: 'Teststraße 1',
        addressZip: '1010',
        addressCity: 'Wien',
        lastName: 'User',
      })
      .expect(400);

    expect(res.body.code).toBe('VEHICLE_YEAR_OUT_OF_RANGE');
  });

  describe('/api/workshop/register (POST) - existing VIN (AUT-1942)', () => {
    const body = (extra: Record<string, unknown> = {}) => ({
      vin: 'VWZZZ194200000001',
      plate: 'W-1942AB',
      make: 'VW',
      model: 'Golf VII',
      year: 2018,
      firstName: 'Max',
      addressStreet: 'Teststraße 1',
      addressZip: '1010',
      addressCity: 'Wien',
      lastName: 'Mustermann',
      email: 'max.1942@test.com',
      ...extra,
    });

    it('answers 403 for a technician with and without confirmOwnerChange', async () => {
      for (const extra of [{}, { confirmOwnerChange: true }]) {
        await request(app.getHttpServer())
          .post('/api/workshop/register')
          .set('Authorization', `Bearer ${techAuthToken}`)
          .send(body(extra))
          .expect(403);
      }
    });

    it('answers 400 VEHICLE_VIN_INVALID for a VIN of the wrong length or with I/O/Q', async () => {
      for (const vin of ['VWZZZ19420000', 'VWZZZ1942000000IO']) {
        const res = await request(app.getHttpServer())
          .post('/api/workshop/register')
          .set('Authorization', `Bearer ${authToken}`)
          .send(body({ vin }))
          .expect(400);
        expect(res.body.code).toBe('VEHICLE_VIN_INVALID');
      }
    });

    it('answers 409 for a VIN typed with spaces and lower case (AUT-2402)', async () => {
      const max = await prisma.customer.create({
        data: {
          address_street: 'Teststraße 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
          tenant_id: tenantId,
          first_name: 'Max',
          last_name: 'Mustermann',
          type: 'PRIVATE',
        },
      });
      await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          vin: 'VWZZZ240200000001',
          plate: 'W-2402AB',
          plate_normalized: 'W2402AB',
          make: 'VW',
          model: 'Golf VII',
          year: 2018,
          customer_id: max.id,
        },
      });

      const res = await request(app.getHttpServer())
        .post('/api/workshop/register')
        .set('Authorization', `Bearer ${authToken}`)
        .send(
          body({
            vin: 'vwzzz 2402 0000 0001',
            plate: 'W-NEU2402',
            firstName: 'Fritz',
            addressStreet: 'Teststraße 1',
            addressZip: '1010',
            addressCity: 'Wien',
            lastName: 'Fremd',
            email: 'fritz.2402@test.com',
          }),
        )
        .expect(409);
      expect(res.body).toMatchObject({
        code: 'VEHICLE_ALREADY_EXISTS',
        plate: 'W-2402AB',
        ownerName: 'Max Mustermann',
      });
      expect(
        await prisma.vehicle.count({
          where: { tenant_id: tenantId, vin: { contains: ' ' } },
        }),
      ).toBe(0);
    });

    it('answers 409 without confirmation, then hands over with it and keeps the former owner in the history', async () => {
      // Legacy vehicle: contact set, no vehicle_parties rows.
      const max = await prisma.customer.create({
        data: {
          address_street: 'Teststraße 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
          tenant_id: tenantId,
          first_name: 'Max',
          last_name: 'Mustermann',
          type: 'COMPANY',
          company_name: 'Mustermann Bau GmbH',
        },
      });
      const golf = await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          vin: 'VWZZZ194200000001',
          plate: 'W-1942AB',
          plate_normalized: 'W1942AB',
          make: 'VW',
          model: 'Golf VII',
          year: 2018,
          customer_id: max.id,
        },
      });
      const vehicleId = golf.id;
      const customersBefore = await prisma.customer.count({
        where: { tenant_id: tenantId },
      });

      const conflict = await request(app.getHttpServer())
        .post('/api/workshop/register')
        .set('Authorization', `Bearer ${authToken}`)
        .send(
          body({
            plate: 'W-NEU1942',
            firstName: 'Fritz',
            addressStreet: 'Teststraße 1',
            addressZip: '1010',
            addressCity: 'Wien',
            lastName: 'Fremd',
            email: 'fritz.1942@test.com',
          }),
        )
        .expect(409);
      expect(conflict.body).toMatchObject({
        code: 'VEHICLE_ALREADY_EXISTS',
        vehicleId,
        plate: 'W-1942AB',
        ownerName: 'Mustermann Bau GmbH (Max Mustermann)',
      });
      expect(
        await prisma.customer.count({ where: { tenant_id: tenantId } }),
      ).toBe(customersBefore);
      const unchanged = await prisma.vehicle.findFirstOrThrow({
        where: { id: vehicleId, tenant_id: tenantId },
      });
      expect(unchanged.plate).toBe('W-1942AB');

      await request(app.getHttpServer())
        .post('/api/workshop/register')
        .set('Authorization', `Bearer ${authToken}`)
        .send(
          body({
            plate: 'W-NEU1942',
            firstName: 'Fritz',
            addressStreet: 'Teststraße 1',
            addressZip: '1010',
            addressCity: 'Wien',
            lastName: 'Fremd',
            email: 'fritz.1942@test.com',
            confirmOwnerChange: true,
          }),
        )
        .expect(201);

      const owners = await prisma.vehicleParty.findMany({
        where: { tenant_id: tenantId, vehicle_id: vehicleId, role: 'OWNER' },
        include: { customer: true },
      });
      expect(owners.map((o) => o.customer.last_name).sort()).toEqual([
        'Fremd',
        'Mustermann',
      ]);
      const former = owners.find((o) => o.customer.last_name === 'Mustermann');
      expect(former?.valid_to).not.toBeNull();
    });
  });

  it('/api/workshop/register (POST) - 403 for a role without register permission', async () => {
    await request(app.getHttpServer())
      .post('/api/workshop/register')
      .set('Authorization', `Bearer ${techAuthToken}`)
      .send({
        vin: 'TECHVIN403',
        plate: 'T-403',
        make: 'Fiat',
        model: 'Punto',
        year: 2015,
        firstName: 'Tech',
        addressStreet: 'Teststraße 1',
        addressZip: '1010',
        addressCity: 'Wien',
        lastName: 'Denied',
        email: 'tech-denied@test.com',
      })
      .expect(403);
  });

  it('/api/workshop/register (POST) - AUT-1943: shared email under another name needs an explicit choice', async () => {
    const owner = await prisma.customer.create({
      data: {
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        tenant_id: tenantId,
        first_name: 'Max',
        last_name: 'Mustermann',
        email: 'aut1943-max@example.at',
        phone: '+43 664 1234567',
        type: 'COMPANY',
        company_name: 'Mustermann Bau GmbH',
      },
    });
    const body = {
      vin: 'AUT1943VXN0000001',
      plate: 'W-1943',
      make: 'Fiat',
      model: 'Punto',
      year: 2015,
      firstName: 'Susanne',
      addressStreet: 'Teststraße 1',
      addressZip: '1010',
      addressCity: 'Wien',
      lastName: 'Andere',
      email: 'aut1943-max@example.at',
      phone: '0699 1111111',
    };
    const post = registerPoster(body);

    const conflict = await post({}).expect(409);
    expect(conflict.body).toMatchObject({
      code: 'WORKSHOP_INTAKE_CUSTOMER_EMAIL_MATCH',
      candidateCustomerId: owner.id,
      candidateName: 'Mustermann Bau GmbH (Max Mustermann)',
    });
    expect(await prisma.vehicle.count({ where: { vin: body.vin } })).toBe(0);

    const created = await post({ createNewCustomer: true }).expect(201);
    expect(created.body.customer.first_name).toBe('Susanne');
    expect(created.body.customer.id).not.toBe(owner.id);
    expect(created.body.customer.email).toBe('aut1943-max@example.at');
  });

  it('/api/workshop/register (POST) - AUT-4016: parallel identical requests create one customer and one vehicle', async () => {
    const post = registerPoster({
      plate: 'W-4016AB',
      make: 'VW',
      model: 'Polo',
      year: 2020,
      firstName: 'Doris',
      lastName: 'Doppelklick',
      addressStreet: 'Teststraße 1',
      addressZip: '1010',
      addressCity: 'Wien',
    });

    const responses = await Promise.all([post({}), post({}), post({})]);

    expect(responses.map((res) => res.status).sort()).toEqual([201, 409, 409]);
    for (const res of responses.filter((r) => r.status === 409)) {
      expect(res.body.code).toBe('VEHICLE_ALREADY_EXISTS');
    }
    expect(
      await prisma.customer.count({
        where: { tenant_id: tenantId, last_name: 'Doppelklick' },
      }),
    ).toBe(1);
    expect(
      await prisma.vehicle.count({
        where: { tenant_id: tenantId, plate_normalized: 'W4016AB' },
      }),
    ).toBe(1);
  });

  it('/api/workshop/register (POST) - AUT-1945: same phone in another spelling needs an explicit choice', async () => {
    const owner = await prisma.customer.create({
      data: {
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        tenant_id: tenantId,
        first_name: 'Erwin',
        last_name: 'Telefonbuch',
        email: 'aut1945-erwin@example.at',
        phone: '+43 664 7654321',
        type: 'COMPANY',
        company_name: 'Telefonbuch Bau GmbH',
      },
    });
    const body = {
      vin: 'AUT1945VXN0000001',
      plate: 'W-1945',
      make: 'Fiat',
      model: 'Punto',
      year: 2015,
      firstName: 'Erwin',
      addressStreet: 'Teststraße 1',
      addressZip: '1010',
      addressCity: 'Wien',
      lastName: 'Telefonbuch',
      email: 'aut1945-erwin-2@example.at',
      phone: '0664 7654321',
    };
    const post = registerPoster(body);

    const conflict = await post({}).expect(409);
    expect(conflict.body).toMatchObject({
      candidateCustomerId: owner.id,
      candidateName: 'Telefonbuch Bau GmbH (Erwin Telefonbuch)',
    });
    expect(
      await prisma.customer.count({
        where: { tenant_id: tenantId, last_name: 'Telefonbuch' },
      }),
    ).toBe(1);

    const used = await post({ customerId: owner.id }).expect(201);
    expect(used.body.customer.id).toBe(owner.id);
  });

  it('/api/workshop/register (POST) - AUT-3925: a company gets vehicle and order; same UID or name names it', async () => {
    const body = {
      vin: 'AUT3925VXN0000001',
      plate: 'W-3925',
      make: 'Fiat',
      model: 'Ducato',
      customerType: 'COMPANY',
      companyName: 'Quickfirma Bau GmbH',
      vatId: 'ATU39250001',
      addressStreet: 'Teststraße 1',
      addressZip: '1010',
      addressCity: 'Wien',
    };
    const post = registerPoster(body);

    const created = await post({}).expect(201);
    expect(created.body.customer).toMatchObject({
      tenant_id: tenantId,
      type: 'COMPANY',
      company_name: 'Quickfirma Bau GmbH',
      vat_id: 'ATU39250001',
      first_name: '',
    });
    const order = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId: created.body.customer.id,
        vehicleId: created.body.id,
        odometer: 1000,
        fuelLevel: 50,
      })
      .expect(201);
    expect(order.body.customer.company_name).toBe('Quickfirma Bau GmbH');

    for (const twin of [
      { companyName: 'Anderer Name GmbH' },
      { vatId: undefined, companyName: 'quickfirma bau gmbh' },
    ]) {
      const conflict = await post({
        vin: 'AUT3925VXN0000002',
        plate: 'W-3926',
        ...twin,
      }).expect(409);
      expect(conflict.body).toMatchObject({
        code: 'WORKSHOP_INTAKE_CUSTOMER_EMAIL_MATCH',
        candidateCustomerId: created.body.customer.id,
        candidateName: 'Quickfirma Bau GmbH',
      });
    }
  });
});

describe('Workshop intake — registration document (AUT-537)', () => {
  let app: INestApplication;
  let authToken: string;
  let tenantId: string;

  beforeAll(async () => {
    process.env.REGISTRATION_DOCUMENT_EXTRACTION_PROVIDER = 'fake';
    const { REGISTRATION_DOCUMENT_EXTRACTION_PROVIDER } =
      await import('../src/registration-intake/registration-document-extraction-provider.js');
    const { createRegistrationDocumentExtractionProvider } =
      await import('../src/registration-intake/registration-document-extraction-provider.factory.js');
    const { REGISTRATION_INTAKE_BYTE_STORAGE } =
      await import('../src/registration-intake/registration-intake-byte-storage.js');
    const { InMemoryRegistrationIntakeByteStorage } =
      await import('./support/in-memory-registration-intake-storage.js');
    const { encodeRegistrationIntakeFixtureBytes } =
      await import('../src/registration-intake/registration-intake-fixture-bytes.js');
    globalThis.__regIntakeBytes = encodeRegistrationIntakeFixtureBytes;

    app = await createE2eApp((builder) =>
      builder
        .overrideProvider(REGISTRATION_DOCUMENT_EXTRACTION_PROVIDER)
        .useFactory({
          factory: () =>
            createRegistrationDocumentExtractionProvider(process.env),
        })
        .overrideProvider(REGISTRATION_INTAKE_BYTE_STORAGE)
        .useValue(new InMemoryRegistrationIntakeByteStorage()),
    );
    const prisma = app.get(PrismaService);
    const tenant = await createTestTenant(prisma, 'workshop-reg-intake');
    tenantId = tenant.tenantId;
    authToken = createTestAuthToken(app.get(AuthService), tenant);
  });

  afterAll(async () => {
    if (tenantId) {
      const prisma = app.get(PrismaService);
      const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
      await tenantPrisma.registrationIntakeBytePurge.deleteMany({
        where: { tenant_id: tenantId },
      });
      await tenantPrisma.registrationDocumentIntake.deleteMany({
        where: { tenant_id: tenantId },
      });
      await cleanupTestTenantGraph(prisma, tenantId);
    }
    await teardownTestApp(app);
  });

  it('photo → review → confirmed customer/vehicle without duplicate on re-apply', async () => {
    const encode = globalThis.__regIntakeBytes;
    const front = encode('front-clear');
    const create = await request(app.getHttpServer())
      .post('/api/workshop/registration-intakes')
      .set('Authorization', `Bearer ${authToken}`)
      .set('Idempotency-Key', 'workshop-snap-1')
      .field('sides', 'FRONT')
      .attach('files', front, 'front.jpg')
      .expect(201);
    expect(create.body.state).toBe('AWAITING_REVIEW');

    const body = {
      vin: 'WVWZZZSYNTH000001',
      plate: 'W SYNTH 1',
      holder: { firstName: 'pilot', lastName: 'customer' },
      nationalcode: 'NC1001',
      firstRegistration: '2019-03-12',
      make: 'Synthetic',
      model: 'Demo',
      year: 2019,
    };
    await request(app.getHttpServer())
      .post(`/api/workshop/registration-intakes/${create.body.id}/apply`)
      .set('Authorization', `Bearer ${authToken}`)
      .send(body)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/workshop/registration-intakes/${create.body.id}/apply`)
      .set('Authorization', `Bearer ${authToken}`)
      .send(body)
      .expect(200);

    const tenantPrisma = createTenantAwarePrisma(
      app.get(PrismaService),
      tenantId,
    );
    expect(await tenantPrisma.vehicle.count()).toBe(1);
  });
});
