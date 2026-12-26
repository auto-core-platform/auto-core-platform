import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import {
  createGlobalValidationPipe,
  GlobalExceptionFilter,
} from '../src/common/index.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { toViennaDayString } from '../src/vehicle/pickerl/pickerl-date.util.js';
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

type Fixture = {
  orderId: string;
  taskId: string;
  partLineId: string;
  laborLineId: string;
};

type Approval = {
  id: string;
  status: string;
  claimId: string | null;
  previousRequestId: string | null;
  superseded: boolean;
  hints: string[];
  coveredLineIds: string[];
  proposal: {
    workNet: string;
    manufacturerNet: string;
    restNet: string;
    overMaximumNet: string;
  } | null;
};

type ClaimBody = { id: string; claimedAmountNet: string };

const DAY_MS = 86_400_000;
/** Days are relative to today in Vienna, the day the API compares with. */
const dayFromToday = (offset: number) =>
  toViennaDayString(new Date(Date.now() + offset * DAY_MS));

describe('Warranty approval requests (AUT-4582, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let authService: AuthService;
  let tenant: TestTenantResult;
  let prisma: PrismaService;
  let siteId: string;
  let token: string;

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
    tenant = await createTestTenant(basePrisma, 'warranty-approvals');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    token = createTestAuthToken(authService, tenant);
    siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
    await prisma.financeSettings.upsert({
      where: { tenant_id: tenant.tenantId },
      update: { split_invoicing_enabled: true },
      create: {
        tenant_id: tenant.tenantId,
        fiscal_year_start_month: 1,
        next_invoice_number: 1,
        invoice_prefix: 'RE-{YYYY}-',
        workshop_order_prefix: 'WO-{YYYY}-',
        split_invoicing_enabled: true,
      },
    });
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId).catch(
      () => undefined,
    );
  });

  afterAll(async () => {
    await teardownTestApp(app, basePrisma);
  });

  /** Part 2,000.00 and labor 1,000.00 (10 h at 100.00). */
  async function seedOrder(
    status: 'INTAKE' | 'IN_PROGRESS' = 'INTAKE',
  ): Promise<Fixture> {
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Demo',
        last_name: 'Kunde',
        type: 'PRIVATE',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: customer.id,
        make: 'Demo',
        model: 'Roadster',
        year: 2021,
        vin: `DEMO${randomUUID().replace(/-/g, '').slice(0, 13)}`.toUpperCase(),
        plate: 'W-DEMO-1',
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        order_number: `WO-AUT4582-${randomUUID().slice(0, 8)}`,
        status,
        odometer: 84210,
        fuel_level: 50,
      },
    });
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_order_id: order.id,
        title: 'Getriebe instand setzen',
      },
    });
    const line = (
      type: 'PART' | 'LABOR',
      quantity: number,
      unitPrice: number,
    ) =>
      prisma.workshopTaskLineItem.create({
        data: {
          tenant_id: tenant.tenantId,
          workshop_task_id: task.id,
          type,
          item_no: `${type}-1`,
          description: `${type} line`,
          quantity,
          unit_price: unitPrice,
        },
      });
    const part = await line('PART', 1, 2000);
    const labor = await line('LABOR', 10, 100);
    return {
      orderId: order.id,
      taskId: task.id,
      partLineId: part.id,
      laborLineId: labor.id,
    };
  }

  const base = (orderId: string) =>
    `/api/workshop/orders/${orderId}/warranty-approvals`;
  const server = () => app.getHttpServer();
  const auth = (req: request.Test, as = token) =>
    req.set('Authorization', `Bearer ${as}`);

  async function ask(
    fixture: Fixture,
    body: Record<string, unknown> = {},
  ): Promise<Approval> {
    const res = await auth(request(server()).post(base(fixture.orderId)))
      .send({
        type: 'KULANZ',
        reason: 'Getriebe schaltet nicht',
        lineItemIds: [fixture.partLineId, fixture.laborLineId],
        ...body,
      })
      .expect(201);
    return res.body as Approval;
  }

  async function answer(
    fixture: Fixture,
    requestId: string,
    body: Record<string, unknown> = {},
  ): Promise<Approval> {
    const res = await auth(
      request(server()).put(`${base(fixture.orderId)}/${requestId}/answer`),
    )
      .send({
        status: 'APPROVED_IN_PART',
        approvalNumber: '4711',
        validUntil: dayFromToday(30),
        partsSharePct: 70,
        laborSharePct: 50,
        maxAmountNet: 3000,
        ...body,
      })
      .expect(200);
    return res.body as Approval;
  }

  async function list(fixture: Fixture): Promise<Approval[]> {
    const res = await auth(request(server()).get(base(fixture.orderId))).expect(
      200,
    );
    return (res.body as { data: Approval[] }).data;
  }

  const bearers = async (fixture: Fixture) =>
    (
      await prisma.workshopTaskLineItem.findMany({
        where: { workshop_task_id: fixture.taskId },
        orderBy: { item_no: 'asc' },
      })
    ).map((line) => [
      line.item_no,
      line.cost_bearer,
      line.customer_share_pct?.toFixed(2) ?? null,
    ]);

  const apply = (fixture: Fixture, requestId: string, restPayer: string) =>
    auth(
      request(server()).post(`${base(fixture.orderId)}/${requestId}/apply`),
    ).send({ restPayer });

  it('lists nothing for an order without a request', async () => {
    const fixture = await seedOrder();

    await expect(list(fixture)).resolves.toEqual([]);
  });

  it('proposes and applies 70 % parts and 50 % labour of 3,000.00 to the cent', async () => {
    const fixture = await seedOrder();
    const asked = await ask(fixture);
    expect(asked.hints).toEqual(['AWAITING_ANSWER']);

    const approved = await answer(fixture, asked.id);
    expect(approved.proposal).toMatchObject({
      workNet: '3000.00',
      manufacturerNet: '1900.00',
      restNet: '1100.00',
      overMaximumNet: '0.00',
    });
    expect(approved.hints).toEqual([]);

    await apply(fixture, asked.id, 'CUSTOMER').expect(201);
    await expect(bearers(fixture)).resolves.toEqual([
      ['LABOR-1', 'GOODWILL', '50.00'],
      ['PART-1', 'GOODWILL', '30.00'],
    ]);
  });

  it('leaves a line of the task that was not selected out of shares and claim', async () => {
    const fixture = await seedOrder();
    const asked = await ask(fixture, { lineItemIds: [fixture.partLineId] });

    const approved = await answer(fixture, asked.id);
    expect(approved.proposal).toMatchObject({
      workNet: '2000.00',
      manufacturerNet: '1400.00',
      restNet: '600.00',
    });

    await apply(fixture, asked.id, 'CUSTOMER').expect(201);
    // The unselected line keeps no payer of its own, which bills the customer.
    await expect(bearers(fixture)).resolves.toEqual([
      ['LABOR-1', null, null],
      ['PART-1', 'GOODWILL', '30.00'],
    ]);

    await prisma.workshopTask.update({
      where: { id: fixture.taskId },
      data: { status: 'DONE' },
    });
    const claim = await auth(
      request(server()).post(`${base(fixture.orderId)}/${asked.id}/claim`),
    ).expect(201);
    const lines = await prisma.warrantyClaimLine.findMany({
      where: { warranty_claim_id: (claim.body as { id: string }).id },
    });
    expect(lines.map((line) => line.workshop_task_line_item_id)).toEqual([
      fixture.partLineId,
    ]);
    expect(Number((claim.body as ClaimBody).claimedAmountNet)).toBe(1400);
  });

  it.each(['REFUSED', 'APPROVED'])(
    'changes no payer and makes no claim on a replaced %s request',
    async (status) => {
      const fixture = await seedOrder();
      const first = await ask(fixture);
      await answer(fixture, first.id, { status });
      const second = await ask(fixture, { previousRequestId: first.id });
      await answer(fixture, second.id);
      const replaced = (res: request.Response) =>
        expect((res.body as { code: string }).code).toBe(
          'WARRANTY_APPROVAL_REPLACED',
        );

      await apply(fixture, first.id, 'CUSTOMER').expect(409).expect(replaced);
      await auth(
        request(server()).post(`${base(fixture.orderId)}/${first.id}/claim`),
      )
        .expect(409)
        .expect(replaced);
    },
  );

  it('warns about work above the maximum and proposes the difference', async () => {
    const fixture = await seedOrder();
    const asked = await ask(fixture);
    await answer(fixture, asked.id);
    await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_id: fixture.taskId,
        type: 'PART',
        item_no: 'PART-2',
        description: 'Extra part',
        quantity: 1,
        unit_price: 400,
      },
    });

    const [request_] = await list(fixture);
    expect(request_.hints).toEqual(['OVER_MAXIMUM']);
    expect(request_.proposal).toMatchObject({
      workNet: '3400.00',
      overMaximumNet: '400.00',
    });
    expect(Number(request_.proposal?.manufacturerNet)).toBeLessThanOrEqual(
      (2400 * 0.7 + 1000 * 0.5) * (3000 / 3400),
    );
  });

  it('flags an expired approval on the request and on the order list', async () => {
    const fixture = await seedOrder();
    const asked = await ask(fixture);
    const expired = await answer(fixture, asked.id, {
      validUntil: dayFromToday(-1),
    });
    expect(expired.hints).toEqual(['EXPIRED']);

    const orders = await auth(
      request(server()).get('/api/workshop/orders'),
    ).expect(200);
    const rows = (
      orders.body as {
        data: Array<{ id: string; warrantyApprovalExpired: boolean }>;
      }
    ).data;
    expect(
      rows.find((row) => row.id === fixture.orderId)?.warrantyApprovalExpired,
    ).toBe(true);
  });

  it('warns that work started without an answer', async () => {
    const fixture = await seedOrder('IN_PROGRESS');

    await expect(ask(fixture)).resolves.toMatchObject({
      hints: ['WORK_STARTED_WITHOUT_ANSWER'],
    });
  });

  it.each([
    ['CUSTOMER', 'CUSTOMER'],
    ['DEALER', 'INTERNAL'],
  ])(
    'moves the lines of a refused request to %s without retyping',
    async (restPayer, bearer) => {
      const fixture = await seedOrder();
      const asked = await ask(fixture);
      await answer(fixture, asked.id, { status: 'REFUSED' });

      await apply(fixture, asked.id, restPayer).expect(201);

      await expect(bearers(fixture)).resolves.toEqual([
        ['LABOR-1', bearer, null],
        ['PART-1', bearer, null],
      ]);
    },
  );

  it('links a request for a higher amount and keeps the first one', async () => {
    const fixture = await seedOrder();
    const first = await ask(fixture);
    await answer(fixture, first.id);
    const second = await ask(fixture, {
      previousRequestId: first.id,
      plannedAmountNet: 3600,
    });
    await answer(fixture, second.id, { maxAmountNet: 3600 });

    const all = await list(fixture);
    expect(all.map((r) => [r.id, r.previousRequestId, r.superseded])).toEqual([
      [first.id, null, true],
      [second.id, first.id, false],
    ]);
  });

  it('covers work added since the first request in the request for more', async () => {
    const fixture = await seedOrder();
    const first = await ask(fixture);
    await answer(fixture, first.id);
    const added = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_id: fixture.taskId,
        type: 'PART',
        item_no: 'PART-2',
        description: 'Extra part',
        quantity: 1,
        unit_price: 400,
      },
    });

    // What the dialog preselects for "ask for more".
    const [before] = await list(fixture);
    expect(before.coveredLineIds).toHaveLength(3);
    const second = await ask(fixture, {
      previousRequestId: first.id,
      lineItemIds: before.coveredLineIds,
      plannedAmountNet: 3600,
    });
    const approved = await answer(fixture, second.id, { maxAmountNet: 3600 });
    expect(approved.proposal).toMatchObject({
      workNet: '3400.00',
      manufacturerNet: '2180.00',
      restNet: '1220.00',
    });

    await apply(fixture, second.id, 'CUSTOMER').expect(201);
    await expect(bearers(fixture)).resolves.toEqual([
      ['LABOR-1', 'GOODWILL', '50.00'],
      ['PART-1', 'GOODWILL', '30.00'],
      ['PART-2', 'GOODWILL', '30.00'],
    ]);

    await prisma.workshopTask.update({
      where: { id: fixture.taskId },
      data: { status: 'DONE' },
    });
    const claim = await auth(
      request(server()).post(`${base(fixture.orderId)}/${second.id}/claim`),
    ).expect(201);
    const lines = await prisma.warrantyClaimLine.findMany({
      where: { warranty_claim_id: (claim.body as ClaimBody).id },
    });
    expect(lines.map((line) => line.workshop_task_line_item_id).sort()).toEqual(
      [fixture.partLineId, fixture.laborLineId, added.id].sort(),
    );
    expect(Number((claim.body as ClaimBody).claimedAmountNet)).toBe(2180);
  });

  it('copies the finished lines and the number into the claim', async () => {
    const fixture = await seedOrder();
    const asked = await ask(fixture);
    await answer(fixture, asked.id);
    const claimUrl = `${base(fixture.orderId)}/${asked.id}/claim`;

    await auth(request(server()).post(claimUrl))
      .expect(422)
      .expect((res) =>
        expect((res.body as { code: string }).code).toBe(
          'WARRANTY_APPROVAL_NO_DONE_LINES',
        ),
      );
    await prisma.workshopTask.update({
      where: { id: fixture.taskId },
      data: { status: 'DONE' },
    });

    const claim = await auth(request(server()).post(claimUrl)).expect(201);
    expect(claim.body).toMatchObject({
      type: 'KULANZ',
      status: 'DRAFT',
      complaint: 'Getriebe schaltet nicht',
      externalReference: '4711',
      claimedAmountNet: '1900.00',
      linesNetAmount: '3000.00',
    });
    await auth(request(server()).post(claimUrl)).expect(409);
    await expect(list(fixture)).resolves.toMatchObject([
      { claimId: (claim.body as { id: string }).id },
    ]);
  });

  it('refuses incomplete answers, early claims and lines of another order', async () => {
    const fixture = await seedOrder();
    const asked = await ask(fixture);
    const other = await seedOrder();

    await auth(
      request(server()).put(`${base(fixture.orderId)}/${asked.id}/answer`),
    )
      .send({ status: 'APPROVED' })
      .expect(422);
    await auth(
      request(server()).post(`${base(fixture.orderId)}/${asked.id}/claim`),
    ).expect(409);
    await apply(fixture, asked.id, 'CUSTOMER').expect(409);
    await auth(request(server()).post(base(fixture.orderId)))
      .send({
        type: 'KULANZ',
        reason: 'x',
        lineItemIds: [other.partLineId],
      })
      .expect(422);
  });

  it('answers 403 to mechanics on every route', async () => {
    const fixture = await seedOrder();
    const asked = await ask(fixture);
    const uid = `approval-tech-${randomUUID()}`;
    const user = await basePrisma.user.create({
      data: { firebaseUid: uid, email: `${uid}@test.local` },
    });
    await seedTestTenantMember(basePrisma, {
      tenantId: tenant.tenantId,
      userId: user.id,
      role: 'TECH',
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
    const tech = authService.createTestToken({
      sub: uid,
      email: `${uid}@test.local`,
      tenantId: tenant.tenantId,
      role: 'TECH',
    });
    const url = base(fixture.orderId);

    await auth(request(server()).get(url), tech).expect(403);
    await auth(request(server()).post(url), tech).send({}).expect(403);
    await auth(request(server()).put(`${url}/${asked.id}/answer`), tech)
      .send({})
      .expect(403);
    await auth(request(server()).post(`${url}/${asked.id}/apply`), tech)
      .send({})
      .expect(403);
    await auth(request(server()).post(`${url}/${asked.id}/claim`), tech).expect(
      403,
    );
  });
});
