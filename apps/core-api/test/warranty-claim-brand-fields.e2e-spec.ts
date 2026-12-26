import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import {
  createGlobalValidationPipe,
  GlobalExceptionFilter,
} from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestTenantMember,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

interface OrderFixture {
  orderId: string;
  taskId: string;
  labourId: string;
  labour2Id: string;
  partId: string;
  part2Id: string;
}

const alphaConfig = {
  dealerNumber: 'H-4711',
  fields: [
    { key: 'dealerNumber', required: true },
    { key: 'vin', required: true },
    { key: 'faultCode', required: true, maxLength: 6, codes: ['F100', 'F200'] },
    { key: 'causingPart', required: true },
    { key: 'mainLabour', required: true },
    { key: 'photo', required: true },
    { key: 'mileage', required: true },
    { key: 'parts', required: false },
    { key: 'labourHours', required: false },
    { key: 'externalWorkAmount', required: false },
    { key: 'technician', required: false },
    { key: 'advisor', required: false },
    { key: 'repairStart', required: false },
    { key: 'repairEnd', required: false },
  ],
  shares: { parts: 50 },
  maxAmounts: { labour: 100 },
  answer: {
    numberColumn: 'Nummer',
    statusColumn: 'Status',
    amountColumn: 'Betrag',
    reasonColumn: 'Grund',
    approvedValues: ['genehmigt'],
    rejectedValues: ['abgelehnt'],
  },
};
const betaConfig = {
  fields: [{ key: 'damageCode', required: true }],
  shares: {},
  maxAmounts: {},
};

describe('Warranty claim fields per brand (AUT-4583, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let authService: AuthService;
  let tenant: TestTenantResult;
  let token: string;
  let siteId: string;
  let alphaId: number;
  let betaId: number;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    app.useGlobalFilters(new GlobalExceptionFilter());
    await app.init();
    basePrisma = app.get(PrismaService);
    authService = app.get(AuthService);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(basePrisma, 'warranty-brand-fields');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    token = createTestAuthToken(authService, tenant);
    siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
    alphaId = await seedBrand('Alpha');
    betaId = await seedBrand('Beta');
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
  });

  afterAll(async () => {
    await teardownTestApp(app, basePrisma);
  });

  async function seedBrand(name: string): Promise<number> {
    const brand = await prisma.brand.create({
      data: {
        tenant_id: tenant.tenantId,
        name,
        normalized_name: name.toLowerCase(),
        isVehicleMake: true,
      },
    });
    return brand.id;
  }

  async function seedOrder(brandId: number): Promise<OrderFixture> {
    const tenantId = tenant.tenantId;
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Demo',
        last_name: 'Kunde',
        type: 'PRIVATE',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customer.id,
        make: 'Demo',
        make_brand_id: brandId,
        model: 'Roadster',
        year: 2021,
        vin: `DEMO${randomUUID().replace(/-/g, '').slice(0, 13)}`.toUpperCase(),
        plate: 'W-DEMO-1',
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        order_number: `WO-AUT4583-${randomUUID().slice(0, 8)}`,
        status: 'INTAKE',
        odometer: 84210,
        fuel_level: 50,
      },
    });
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: order.id,
        title: 'Kupplung',
      },
    });
    const line = async (type: 'LABOR' | 'PART', itemNo: string) =>
      (
        await prisma.workshopTaskLineItem.create({
          data: {
            tenant_id: tenantId,
            workshop_task_id: task.id,
            type,
            item_no: itemNo,
            description: itemNo,
            quantity: type === 'LABOR' ? 2 : 1,
            unit_price: 100,
          },
        })
      ).id;
    return {
      orderId: order.id,
      taskId: task.id,
      labourId: await line('LABOR', 'LAB-1'),
      labour2Id: await line('LABOR', 'LAB-2'),
      partId: await line('PART', 'P-1'),
      part2Id: await line('PART', 'P-2'),
    };
  }

  const api = (auth = token) => {
    const server = app.getHttpServer();
    const bearer = { Authorization: `Bearer ${auth}` };
    return {
      get: (path: string) =>
        request(server).get(`/api/workshop${path}`).set(bearer),
      post: (path: string) =>
        request(server).post(`/api/workshop${path}`).set(bearer),
      put: (path: string) =>
        request(server).put(`/api/workshop${path}`).set(bearer),
      patch: (path: string) =>
        request(server).patch(`/api/workshop${path}`).set(bearer),
      delete: (path: string) =>
        request(server).delete(`/api/workshop${path}`).set(bearer),
    };
  };

  const saveSetting = (brandId: number, config: object) =>
    api().put(`/warranty-settings/${brandId}`).send(config).expect(200);

  async function createClaim(
    order: OrderFixture,
    lineItemIds = [order.labourId, order.partId],
  ): Promise<string> {
    const response = await api()
      .post(`/orders/${order.orderId}/warranty-claims`)
      .send({
        type: 'GARANTIE',
        complaint: 'Kupplung rutscht',
        claimedAmountNet: 300,
        lineItemIds,
      })
      .expect(201);
    return response.body.id as string;
  }

  const patch = (orderId: string, claimId: string, body: object) =>
    api().patch(`/orders/${orderId}/warranty-claims/${claimId}`).send(body);

  const fields = async (orderId: string, claimId: string) =>
    (
      await api()
        .get(`/orders/${orderId}/warranty-claims/${claimId}/fields`)
        .expect(200)
    ).body;

  async function seedPhoto(order: OrderFixture): Promise<void> {
    const employee = await prisma.employee.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Demo Mechaniker',
        role: 'MECHANIC',
      },
    });
    await prisma.workshopMedia.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_order_id: order.orderId,
        uploaded_by_employee_id: employee.id,
        storage_bucket: 'demo',
        storage_key: `demo/${randomUUID()}.jpg`,
        url_strategy: 'SIGNED',
        mime_type: 'image/jpeg',
        size_bytes: 10,
      },
    });
  }

  /** A claim of the Alpha brand with everything filled, submitted under `number`. */
  async function submittedClaim(number: string) {
    const order = await seedOrder(alphaId);
    const claimId = await createClaim(order);
    await seedPhoto(order);
    await patch(order.orderId, claimId, {
      data: { faultCode: 'F100' },
      causingPartLineItemId: order.partId,
      mainLabourLineItemId: order.labourId,
    }).expect(200);
    await patch(order.orderId, claimId, {
      status: 'SUBMITTED_EXTERNALLY',
      externalReference: number,
    }).expect(200);
    return { order, claimId };
  }

  it('asks each brand only for its own fields', async () => {
    await saveSetting(alphaId, alphaConfig);
    await saveSetting(betaId, betaConfig);
    const alpha = await seedOrder(alphaId);
    const beta = await seedOrder(betaId);
    const alphaClaim = await createClaim(alpha);
    const betaClaim = await createClaim(beta);

    expect((await fields(alpha.orderId, alphaClaim)).missing).toEqual([
      'faultCode',
      'causingPart',
      'mainLabour',
      'photo',
    ]);
    expect((await fields(beta.orderId, betaClaim)).missing).toEqual([
      'damageCode',
    ]);
    // A field of the other brand is refused.
    await patch(beta.orderId, betaClaim, {
      data: { faultCode: 'F100' },
    }).expect(422);
    // So are a code outside the list and a value over the length.
    await patch(alpha.orderId, alphaClaim, { data: { faultCode: 'X' } }).expect(
      422,
    );
    await patch(alpha.orderId, alphaClaim, {
      data: { faultCode: 'F100-TOO-LONG' },
    }).expect(422);
  });

  it('leaves a brand without a setting as before', async () => {
    const order = await seedOrder(alphaId);
    const claimId = await createClaim(order);

    expect(await fields(order.orderId, claimId)).toMatchObject({
      fields: [],
      missing: [],
    });
    await patch(order.orderId, claimId, {
      status: 'SUBMITTED_EXTERNALLY',
    }).expect(200);
    await api()
      .get(`/orders/${order.orderId}/warranty-claims/${claimId}/transfer-file`)
      .expect(404);
  });

  it('reports the missing fault code once the task is finished, before the handover', async () => {
    await saveSetting(alphaId, alphaConfig);
    const order = await seedOrder(alphaId);
    const claimId = await createClaim(order);
    const readiness = async () =>
      (
        await api()
          .get(`/orders/${order.orderId}/warranty-readiness`)
          .expect(200)
      ).body.data;
    expect(await readiness()).toEqual([]);

    await prisma.workshopTask.update({
      where: { id: order.taskId },
      data: { status: 'DONE' },
    });

    const [entry] = await readiness();
    expect(entry.claimId).toBe(claimId);
    expect(entry.missing).toContain('faultCode');
    const refused = await patch(order.orderId, claimId, {
      status: 'SUBMITTED_EXTERNALLY',
    }).expect(422);
    expect(refused.body.message).toContain('Fehlercode');
    // Nothing of the refused submission stays.
    const row = await prisma.warrantyClaim.findFirstOrThrow({
      where: { id: claimId, tenant_id: tenant.tenantId },
    });
    expect(row.status).toBe('DRAFT');
    expect(row.submitted_at).toBeNull();
  });

  it('keeps two damage cases of one order apart and refuses two causing parts in one', async () => {
    await saveSetting(alphaId, alphaConfig);
    const order = await seedOrder(alphaId);
    const first = await createClaim(order, [order.labourId, order.partId]);
    const second = await createClaim(order, [order.labour2Id, order.part2Id]);

    await patch(order.orderId, first, {
      causingPartLineItemId: order.partId,
      mainLabourLineItemId: order.labourId,
    }).expect(200);
    const saved = await patch(order.orderId, second, {
      causingPartLineItemId: order.part2Id,
      mainLabourLineItemId: order.labour2Id,
    }).expect(200);
    expect(saved.body.causingPartLineItemId).toBe(order.part2Id);

    await patch(order.orderId, first, {
      causingPartLineItemId: [order.partId, order.part2Id],
    }).expect(400);
    // A line of the other case, or a labour line as causing part, is refused too.
    await patch(order.orderId, first, {
      causingPartLineItemId: order.part2Id,
    }).expect(422);
    await patch(order.orderId, first, {
      causingPartLineItemId: order.labourId,
    }).expect(422);
    // A line that leaves the claim is no longer its causing part.
    const without = await patch(order.orderId, first, {
      lineItemIds: [order.labourId],
    }).expect(200);
    expect(without.body.causingPartLineItemId).toBeNull();
  });

  it('gives every known value in portal order and keeps a submitted claim when the setting changes', async () => {
    await saveSetting(alphaId, alphaConfig);
    const { order, claimId } = await submittedClaim('M-1');
    const before = await fields(order.orderId, claimId);
    expect(before.values.map((entry: { key: string }) => entry.key)).toEqual(
      alphaConfig.fields.map((field) => field.key),
    );
    const value = Object.fromEntries(
      before.values.map((entry: { key: string; value: string }) => [
        entry.key,
        entry.value,
      ]),
    );
    expect(value).toMatchObject({
      dealerNumber: 'H-4711',
      mileage: '84210',
      parts: '1 x P-1',
      labourHours: '2',
      causingPart: 'P-1',
    });
    expect(value.vin).toMatch(/^DEMO/);
    // 50 % of 100 parts and at most 100 of 200 labour: 150 expected, 300 claimed.
    expect(
      before.warnings.map((w: { category: string }) => w.category),
    ).toEqual(['labour', 'total']);

    await saveSetting(alphaId, {
      ...betaConfig,
      dealerNumber: 'CHANGED',
    });

    const after = await fields(order.orderId, claimId);
    expect(after.fields).toEqual(before.fields);
    expect(after.values).toEqual(before.values);

    const file = await api()
      .get(`/orders/${order.orderId}/warranty-claims/${claimId}/transfer-file`)
      .expect(200);
    const [header, line] = file.text.replace('\uFEFF', '').split('\r\n');
    expect(header.split(';').slice(0, 3)).toEqual([
      'Händlernummer',
      'FIN',
      'Fehlercode',
    ]);
    expect(line.split(';').slice(0, 3)).toEqual(['H-4711', value.vin, 'F100']);
  });

  it('takes technician, advisor and repair days from the order and its work', async () => {
    await saveSetting(alphaId, alphaConfig);
    const order = await seedOrder(alphaId);
    const claimId = await createClaim(order);
    const employee = await prisma.employee.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Demo Techniker',
        role: 'MECHANIC',
      },
    });
    // The technician is assigned to the order only, and the order was booked before the work started.
    const daysAgo = (days: number) => {
      const at = new Date(Date.now() - days * 86_400_000);
      at.setUTCHours(9, 0, 0, 0);
      return at;
    };
    await prisma.workshopOrder.update({
      where: { id: order.orderId },
      data: { mechanic_id: employee.id, createdAt: daysAgo(30) },
    });
    const started = daysAgo(2);
    const value = async () =>
      Object.fromEntries(
        (await fields(order.orderId, claimId)).values.map(
          (entry: { key: string; value: string }) => [entry.key, entry.value],
        ),
      );
    expect(await value()).toMatchObject({
      technician: 'Demo Techniker',
      repairStart: '',
      repairEnd: '',
    });

    await prisma.laborEntry.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_id: order.taskId,
        employee_id: employee.id,
        started_at: started,
        ended_at: new Date(started.getTime() + 3_600_000),
      },
    });
    await prisma.workshopTask.update({
      where: { id: order.taskId },
      data: { status: 'DONE' },
    });
    const worked = await value();
    expect(worked.repairStart).toBe(started.toISOString().slice(0, 10));
    expect(worked.repairEnd).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(worked).toHaveProperty('advisor');
  });

  it('reads the answer file once, changes nothing the second time and lists unknown numbers', async () => {
    await saveSetting(alphaId, alphaConfig);
    const { order, claimId } = await submittedClaim('M-2');
    const file = Buffer.from(
      'Nummer;Status;Betrag;Grund\r\nM-2;genehmigt;1.250,50;ok\r\nM-404;abgelehnt;;\r\n',
    );
    const upload = () =>
      api()
        .post('/warranty-answers')
        .field('brandId', String(alphaId))
        .attach('file', file, 'answers.csv')
        .expect(201);

    expect((await upload()).body).toEqual({
      updated: 1,
      unchanged: 0,
      unknown: ['M-404'],
      skipped: [],
    });
    const first = await api()
      .get(`/orders/${order.orderId}/warranty-claims/${claimId}`)
      .expect(200);
    expect(first.body).toMatchObject({
      status: 'APPROVED',
      approvedAmountNet: '1250.50',
      decisionNote: 'ok',
    });

    expect((await upload()).body).toMatchObject({ updated: 0, unchanged: 1 });
    const second = await api()
      .get(`/orders/${order.orderId}/warranty-claims/${claimId}`)
      .expect(200);
    expect(second.body.updatedAt).toBe(first.body.updatedAt);
  });

  it('keeps mechanics out of every new endpoint and the advisor out of the setup', async () => {
    const order = await seedOrder(alphaId);
    const claimId = await createClaim(order);
    const member = async (role: 'SALES' | 'TECH') => {
      const uid = `aut4583-${role}-${randomUUID()}`;
      const user = await basePrisma.user.create({
        data: { firebaseUid: uid, email: `${uid}@test.local` },
      });
      await seedTestTenantMember(basePrisma, {
        tenantId: tenant.tenantId,
        userId: user.id,
        role,
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: user.id,
          site_id: siteId,
          is_active: true,
        },
      });
      await basePrisma.user.update({
        where: { id: user.id },
        data: { active_site_id: siteId },
      });
      return authService.createTestToken({
        sub: uid,
        email: `${uid}@test.local`,
        tenantId: tenant.tenantId,
        role,
      });
    };
    const tech = api(await member('TECH'));
    const claim = `/orders/${order.orderId}/warranty-claims/${claimId}`;
    await tech.get('/warranty-settings').expect(403);
    await tech
      .put(`/warranty-settings/${alphaId}`)
      .send(betaConfig)
      .expect(403);
    await tech.delete(`/warranty-settings/${alphaId}`).expect(403);
    await tech.get(`/orders/${order.orderId}/warranty-readiness`).expect(403);
    await tech.get(`${claim}/fields`).expect(403);
    await tech.get(`${claim}/transfer-file`).expect(403);
    await tech
      .post('/warranty-answers')
      .field('brandId', String(alphaId))
      .attach('file', Buffer.from('a'), 'a.csv')
      .expect(403);
    const advisor = api(await member('SALES'));
    await advisor.get(`${claim}/fields`).expect(200);
    await advisor
      .put(`/warranty-settings/${alphaId}`)
      .send(betaConfig)
      .expect(403);
    await advisor.delete(`/warranty-settings/${alphaId}`).expect(403);
  });
});
