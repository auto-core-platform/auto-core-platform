import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { WorkshopEstimatePdfRenderer } from '../src/workshop/workshop-estimate-pdf.renderer.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import { createInMemoryPdfArchive } from './support/in-memory-pdf-archive.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  seedTestEmployee,
} from './tenant-test-utils.js';

const SEND_FLAG = 'CUSTOMER_ESTIMATE_SEND_ENABLED';
const CODE = 'WORKSHOP_ESTIMATE_EXTRA_WORK_UNCONFIRMED';

type Line = {
  id?: string;
  type: 'LABOR';
  itemNo: string;
  description: string;
  qty: number;
  unitPrice: number;
};

const labor = (itemNo: string, unitPrice: number, qty = 1): Line => ({
  type: 'LABOR',
  itemNo,
  description: itemNo,
  qty,
  unitPrice,
});

/** AUT-3871: declined or unconfirmed extra work is never completed or invoiced without one of the two answers. */
describe('Workshop estimate extra work (e2e, AUT-3871)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let adminToken: string;
  let techToken: string;
  let customerId: string;
  let mechanicId: string;
  let previousSendFlag: string | undefined;
  let previousApprovalBaseUrl: string | undefined;

  const api = () => request(app.getHttpServer());
  const admin = () => ({ Authorization: `Bearer ${adminToken}` });

  beforeAll(async () => {
    previousSendFlag = process.env[SEND_FLAG];
    previousApprovalBaseUrl = process.env.ESTIMATE_APPROVAL_BASE_URL;
    process.env.ESTIMATE_APPROVAL_BASE_URL = 'https://portal.example.at';
    process.env[SEND_FLAG] = 'true';
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PdfStorage)
      .useValue(createInMemoryPdfArchive('e2e-estimate-extra-work-archive'))
      .overrideProvider(WorkshopEstimatePdfRenderer)
      .useValue({ render: async () => Buffer.from('%PDF-1.4 stub') })
      .compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    base = app.get(PrismaService);
    const tenant = await createTestTenant(base, 'aut-3871');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(base, tenantId);
    const auth = app.get(AuthService);
    adminToken = createTestAuthToken(auth, tenant);
    techToken = await createMemberBearer(base, auth, tenant, 'TECH');
    await seedReadySellerAndAccountingProfile(prisma, tenantId);

    const siteId = await resolveTestMainSiteId(base, tenantId);
    const tech = await prisma.user.findFirstOrThrow({
      where: { memberships: { some: { tenant_id: tenantId, role: 'TECH' } } },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: tech.id,
        site_id: siteId,
        is_active: true,
      },
    });
    await prisma.user.update({
      where: { id: tech.id },
      data: { active_site_id: siteId },
    });
    mechanicId = (
      await seedTestEmployee(prisma, {
        tenantId,
        name: 'Extra Work Mechanic',
        role: 'MECHANIC',
        userId: tech.id,
      })
    ).id;
    customerId = (
      await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Erika',
          last_name: 'Musterfrau',
          email: `ew-${randomUUID()}@example.com`,
          type: 'PRIVATE',
          address_street: 'Ringstraße 9',
          address_zip: '8020',
          address_city: 'Graz',
          address_country: 'AT',
        },
      })
    ).id;
  });

  afterAll(async () => {
    restoreEnv(SEND_FLAG, previousSendFlag);
    restoreEnv('ESTIMATE_APPROVAL_BASE_URL', previousApprovalBaseUrl);
    if (tenantId) {
      await prisma.domainEventConsumerDelivery.deleteMany();
      await cleanupTestTenantGraph(base, tenantId);
    }
    await teardownTestApp(app, base);
  });

  async function replaceLines(orderId: string, taskId: string, items: Line[]) {
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { id: taskId },
      select: { line_items_version: true },
    });
    await api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set(admin())
      .send({ expectedLineItemsVersion: task.line_items_version, items })
      .expect(200);
  }

  async function currentLines(taskId: string): Promise<Line[]> {
    const rows = await prisma.workshopTaskLineItem.findMany({
      where: { workshop_task_id: taskId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => ({
      id: row.id,
      type: 'LABOR',
      itemNo: row.item_no,
      description: row.description,
      qty: row.quantity.toNumber(),
      unitPrice: row.unit_price.toNumber(),
    }));
  }

  async function sendAndDecide(
    versionId: string,
    decision: 'APPROVED' | 'DECLINED',
    gross: string,
  ) {
    await api()
      .post(`/api/workshop/estimates/${versionId}/send`)
      .set(admin())
      .expect(200);
    await api()
      .post(`/api/workshop/estimates/${versionId}/approve-advisor`)
      .set(admin())
      .send({
        decision,
        channel: 'PHONE',
        amount_quoted_gross: gross,
        note: 'Telefonisch besprochen.',
      })
      .expect(201);
  }

  /** Version 1 approved over one labor line of `net`. */
  async function approvedOrder(net = 269.9, gross = '323.88') {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        vin: `VIN-EW-${randomUUID()}`,
        customer_id: customerId,
      },
    });
    const order = await api()
      .post('/api/workshop/orders')
      .set(admin())
      .send({
        customerId,
        vehicleId: vehicle.id,
        odometer: 90000,
        fuelLevel: 50,
        notes: 'Inspektion',
      })
      .expect(201);
    const orderId = order.body.id as string;
    const task = await api()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(admin())
      .send({ title: 'Inspektion' })
      .expect(201);
    const taskId = task.body.id as string;
    await replaceLines(orderId, taskId, [labor('LAB-BASE', net)]);
    const created = await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(admin())
      .expect(201);
    await sendAndDecide(created.body.versions[0].id, 'APPROVED', gross);
    return { orderId, taskId };
  }

  async function addExtra(orderId: string, taskId: string, net: number) {
    await replaceLines(orderId, taskId, [
      ...(await currentLines(taskId)),
      labor('LAB-EXTRA', net),
    ]);
  }

  /** The ticket's case: version 2 (€ 611,88) is declined, the lines stay on the order. */
  async function declinedOrder() {
    const seeded = await approvedOrder();
    await addExtra(seeded.orderId, seeded.taskId, 240);
    await api()
      .post(`/api/workshop/orders/${seeded.orderId}/estimates/revisions`)
      .set(admin())
      .expect(201);
    const draft = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: {
        estimate: { workshop_order_id: seeded.orderId },
        version: 2,
      },
    });
    await sendAndDecide(draft.id, 'DECLINED', '611.88');
    return seeded;
  }

  const finish = (
    orderId: string,
    taskId: string,
    body: Record<string, unknown> = {},
  ) =>
    api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set(admin())
      .send({ status: 'DONE', ...body });

  const draftInvoice = (orderId: string, body: Record<string, unknown> = {}) =>
    api()
      .post('/api/invoices/drafts')
      .set(admin())
      .send({ workshopOrderId: orderId, ...body });

  const resolve = (orderId: string, body: Record<string, unknown>) =>
    api()
      .post(`/api/workshop/orders/${orderId}/extra-work-resolution`)
      .set(admin())
      .send(body);

  const consent = (amount: string, agreedAt = new Date()) => ({
    mode: 'CUSTOMER_AGREED',
    agreed_by_name: 'Erika Musterfrau',
    agreed_at: agreedAt.toISOString(),
    channel: 'PHONE',
    amount_gross: amount,
  });

  const statusOf = async (orderId: string) =>
    (await prisma.workshopOrder.findFirstOrThrow({ where: { id: orderId } }))
      .status;

  const protocolOf = (orderId: string) =>
    prisma.auditLog.findFirstOrThrow({
      where: {
        tenant_id: tenantId,
        entity_id: orderId,
        source: 'workshop-estimate-extra-work-resolution',
      },
    });

  it('stops completion and invoice draft after a declined version, also with a reason', async () => {
    const { orderId, taskId } = await declinedOrder();

    const refused = await finish(orderId, taskId).expect(409);
    expect(refused.body).toMatchObject({
      code: CODE,
      approvedGross: '323.88',
      currentGross: '611.88',
      declined: 'true',
    });
    await finish(orderId, taskId, {
      estimateOverrideReason: 'Kunde ist informiert',
    }).expect(409);
    expect(await statusOf(orderId)).not.toBe('COMPLETED');

    // The draft of an order that is already completed is stopped the same way.
    await prisma.workshopTask.updateMany({
      where: { id: taskId },
      data: { status: 'DONE' },
    });
    await prisma.workshopOrder.updateMany({
      where: { id: orderId },
      data: { status: 'COMPLETED' },
    });
    const draft = await draftInvoice(orderId, {
      estimateOverrideReason: 'Kunde ist informiert',
    }).expect(409);
    expect(draft.body.code).toBe(CODE);
  });

  it('limits to the approved amount: the declined line is removed, logged and never invoiced', async () => {
    const { orderId, taskId } = await declinedOrder();

    const resolved = await resolve(orderId, {
      mode: 'LIMIT_TO_APPROVED',
    }).expect(201);
    expect(resolved.body.total_gross).toBe('323.88');
    expect((await currentLines(taskId)).map((l) => l.itemNo)).toEqual([
      'LAB-BASE',
    ]);
    const entry = await protocolOf(orderId);
    expect(entry.actor_user_id).toEqual(expect.any(String));
    expect(entry.after).toMatchObject({
      mode: 'LIMIT_TO_APPROVED',
      total_gross_before: '611.88',
      total_gross: '323.88',
      removed_lines: ['LAB-EXTRA'],
    });

    await finish(orderId, taskId).expect(200);
    await draftInvoice(orderId).expect(201);
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { workshop_order_id: orderId },
    });
    expect(invoice.total_gross.toFixed(2)).toBe('323.88');
  });

  it('records the consent with name, time, channel and amount, and then invoices the full amount', async () => {
    const { orderId, taskId } = await declinedOrder();

    const wrongAmount = await resolve(orderId, consent('600.00')).expect(409);
    expect(wrongAmount.body.code).toBe(CODE);
    const early = await resolve(
      orderId,
      consent('611.88', new Date(Date.now() - 3_600_000)),
    ).expect(409);
    expect(early.body.code).toBe('WORKSHOP_ESTIMATE_CONSENT_TIME');
    await resolve(orderId, { mode: 'CUSTOMER_AGREED' }).expect(400);

    const answer = consent('611.88');
    await resolve(orderId, answer).expect(201);
    expect((await protocolOf(orderId)).after).toMatchObject({
      mode: 'CUSTOMER_AGREED',
      agreed_by_name: 'Erika Musterfrau',
      agreed_at: answer.agreed_at,
      channel: 'PHONE',
      amount_gross: '611.88',
    });
    await finish(orderId, taskId).expect(200);
    await draftInvoice(orderId).expect(201);
  });

  it('asks for new work below the threshold, and not once the notice says the customer agreed', async () => {
    const { orderId, taskId } = await approvedOrder();
    await addExtra(orderId, taskId, 10);

    const refused = await finish(orderId, taskId).expect(409);
    expect(refused.body).toMatchObject({ code: CODE, declined: 'false' });

    await api()
      .post(`/api/workshop/orders/${orderId}/overrun/notify`)
      .set(admin())
      .send({
        channel: 'PHONE',
        amount_quoted_gross: '335.88',
        customer_reaction: 'AGREED',
        note: 'Kunde stimmt zu.',
      })
      .expect(201);
    await finish(orderId, taskId).expect(200);
    await draftInvoice(orderId).expect(201);
  });

  it('asks from exactly 10 % above the approval, not below', async () => {
    const below = await approvedOrder(100, '120.00');
    const at = await approvedOrder(100, '120.00');
    for (const [order, net] of [
      [below, 109.99],
      [at, 110],
    ] as const) {
      const [line] = await currentLines(order.taskId);
      await replaceLines(order.orderId, order.taskId, [
        { ...line, unitPrice: net },
      ]);
    }

    await finish(below.orderId, below.taskId).expect(200);
    const refused = await finish(at.orderId, at.taskId).expect(409);
    expect(refused.body).toMatchObject({
      code: CODE,
      currentGross: '132.00',
    });
  });

  it('limits a more expensive approved line back to the approved price', async () => {
    const { orderId, taskId } = await approvedOrder(100, '120.00');
    const [line] = await currentLines(taskId);
    await replaceLines(orderId, taskId, [{ ...line, unitPrice: 150 }]);

    await resolve(orderId, { mode: 'LIMIT_TO_APPROVED' }).expect(201);
    expect((await currentLines(taskId))[0].unitPrice).toBe(100);
    await finish(orderId, taskId).expect(200);
  });

  it('keeps the order open when the mechanic finishes the last task from the queue', async () => {
    const { orderId, taskId } = await declinedOrder();
    await prisma.workshopOrder.updateMany({
      where: { id: orderId },
      data: { mechanic_id: mechanicId, status: 'IN_PROGRESS' },
    });

    const refused = await api()
      .post(`/api/mechanic/tasks/${taskId}/complete`)
      .set('Authorization', techToken)
      .expect(409);
    expect(refused.body.code).toBe(CODE);
    expect(await statusOf(orderId)).toBe('IN_PROGRESS');
  });

  it('refuses the resolution for TECH (403) and for an order of another tenant (404)', async () => {
    const { orderId } = await declinedOrder();
    await api()
      .post(`/api/workshop/orders/${orderId}/extra-work-resolution`)
      .set('Authorization', techToken)
      .send({ mode: 'LIMIT_TO_APPROVED' })
      .expect(403);

    const other = await createTestTenant(base, 'aut-3871-other');
    try {
      await api()
        .post(`/api/workshop/orders/${orderId}/extra-work-resolution`)
        .set(
          'Authorization',
          `Bearer ${createTestAuthToken(app.get(AuthService), other)}`,
        )
        .send({ mode: 'LIMIT_TO_APPROVED' })
        .expect(404);
    } finally {
      await cleanupTestTenantGraph(base, other.tenantId);
    }
  });

  it('defaults to 10 %, accepts 0 to 10 in the settings and then asks from that value', async () => {
    const initial = await api()
      .get('/api/finance/settings')
      .set(admin())
      .expect(200);
    expect(Number(initial.body.estimate_overrun_threshold_pct)).toBe(10);
    const patch = (value: number) =>
      api()
        .patch('/api/finance/settings')
        .set(admin())
        .send({ estimate_overrun_threshold_pct: value });
    await patch(10.5).expect(400);
    await patch(-1).expect(400);
    await api()
      .patch('/api/finance/settings')
      .set('Authorization', techToken)
      .send({ estimate_overrun_threshold_pct: 5 })
      .expect(403);
    try {
      await patch(5).expect(200);
      const { orderId, taskId } = await approvedOrder(100, '120.00');
      const [line] = await currentLines(taskId);
      await replaceLines(orderId, taskId, [{ ...line, unitPrice: 105 }]);
      await finish(orderId, taskId).expect(409);
    } finally {
      await patch(10).expect(200);
    }
  });

  it('migration moves only the old default 15 to 10 and keeps an own value', async () => {
    const sql = readFileSync(
      join(
        process.cwd(),
        'prisma/migrations/20261223200000_aut3871_overrun_threshold_default_10/migration.sql',
      ),
      'utf8',
    );
    const update = sql.slice(sql.indexOf('UPDATE'));
    const rollback = new Error('rollback');
    const seen: number[] = [];
    const migrate = runWithTenantContext(tenantId, () =>
      base.$transaction(async (tx) => {
        for (const value of [15, 25]) {
          await tx.financeSettings.updateMany({
            where: { tenant_id: tenantId },
            data: { estimate_overrun_threshold_pct: value },
          });
          await tx.$executeRawUnsafe(update);
          const row = await tx.financeSettings.findFirstOrThrow({
            where: { tenant_id: tenantId },
          });
          seen.push(row.estimate_overrun_threshold_pct.toNumber());
        }
        throw rollback;
      }),
    );
    await expect(migrate).rejects.toBe(rollback);
    expect(seen).toEqual([10, 25]);
  });
});

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}
