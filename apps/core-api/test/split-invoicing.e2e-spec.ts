import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { createOrderForNewVehicle } from './bill-to-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Split invoicing per cost bearer (AUT-640, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let token: string;
  let ordererId: string;
  let importerId: string;

  const api = () => request(app.getHttpServer());
  const asAdmin = (req: request.Test) =>
    req.set('Authorization', `Bearer ${token}`);

  async function setFlag(enabled: boolean) {
    await prisma.financeSettings.upsert({
      where: { tenant_id: tenantId },
      update: { split_invoicing_enabled: enabled },
      create: {
        tenant_id: tenantId,
        fiscal_year_start_month: 1,
        next_invoice_number: 1001,
        invoice_prefix: 'RE-SPLIT-',
        next_sales_order_number: 1001,
        sales_order_prefix: 'SO-SPLIT-',
        next_workshop_order_number: 1,
        workshop_order_prefix: 'WO-SPLIT-',
        split_invoicing_enabled: enabled,
      },
    });
  }

  /** A completed order with one task per entry; each task has one labor line. */
  async function completedOrder(
    tasks: Array<{ costBearer?: string; unitPrice: number }>,
  ) {
    const order = await createOrderForNewVehicle({
      app,
      prisma,
      tenantId,
      token,
      customerId: ordererId,
    });
    const orderId = order.body.id as string;
    for (const [index, spec] of tasks.entries()) {
      const task = await asAdmin(
        api().post(`/api/workshop/orders/${orderId}/tasks`),
      )
        .send({ title: `Task ${index + 1}` })
        .expect(201);
      await asAdmin(
        api().patch(
          `/api/workshop/orders/${orderId}/tasks/${task.body.id}/line-items`,
        ),
      )
        .send({
          expectedLineItemsVersion: 0,
          items: [
            {
              type: 'LABOR',
              itemNo: `LAB-${index + 1}`,
              description: `Labor ${index + 1}`,
              qty: 1,
              unitPrice: spec.unitPrice,
            },
          ],
        })
        .expect(200);
      await asAdmin(
        api().patch(`/api/workshop/orders/${orderId}/tasks/${task.body.id}`),
      )
        .send({
          status: 'DONE',
          ...(spec.costBearer ? { costBearer: spec.costBearer } : {}),
        })
        .expect(200);
    }
    return orderId;
  }

  const createDraft = (orderId: string) =>
    asAdmin(api().post('/api/invoices/drafts')).send({
      workshopOrderId: orderId,
    });

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    const tenant = await createTestTenant(basePrisma, 'aut-640');
    tenantId = tenant.tenantId;
    // Per-person figures are part of what this spec checks (AUT-3975).
    await basePrisma.tenant.update({
      where: { id: tenant.tenantId },
      data: { person_report_enabled_at: new Date() },
    });
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    token = createTestAuthToken(auth, tenant);
    await seedReadySellerAndAccountingProfile(basePrisma, tenantId);
    ordererId = (await seedInvoiceReadyCustomer(basePrisma, tenantId)).id;
    importerId = (
      await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          type: 'COMPANY',
          company_name: 'Synthetic Importer GmbH',
          first_name: 'Synthetic',
          last_name: 'Importer',
          email: `importer-${randomUUID()}@importer.example`,
          address_street: 'Importerweg 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
          payment_terms_days: 30,
        },
      })
    ).id;
  });

  afterAll(async () => {
    if (basePrisma && tenantId)
      await cleanupTestTenantGraph(basePrisma, tenantId);
    if (app) await teardownTestApp(app);
  });

  it('rejects a warranty task while the flag is off (flag OFF behaves as today)', async () => {
    await setFlag(false);
    const orderId = await completedOrder([{ unitPrice: 80 }]);
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { workshop_order_id: orderId },
    });
    const res = await asAdmin(
      api().patch(`/api/workshop/orders/${orderId}/tasks/${task.id}`),
    ).send({ costBearer: 'WARRANTY' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('SPLIT_INVOICING_DISABLED');

    const draft = await createDraft(orderId).expect(201);
    expect(draft.body.invoices).toBeUndefined();
    expect(draft.body.cost_bearer).toBe('CUSTOMER');
  });

  it('only an owner may change the flag', async () => {
    await asAdmin(api().patch('/api/finance/settings'))
      .send({ split_invoicing_enabled: true })
      .expect(403);
  });

  it('role matrix: the payer routes are closed to roles outside their permission', async () => {
    const auth = app.get(AuthService);
    const tenant = {
      tenantId,
      firebaseUid: 'unused',
      email: 'unused@example.com',
      role: 'ADMIN',
    } as const;
    const tech = await createMemberBearer(basePrisma, auth, tenant, 'TECH');
    const sales = await createMemberBearer(basePrisma, auth, tenant, 'SALES');
    const payload = { cost_bearer: 'WARRANTY', payer_customer_id: importerId };
    const anyId = randomUUID();

    // AUT-4047: the cost bearer summary of an order needs invoice.read.
    await api()
      .get(`/api/invoices/workshop-orders/${anyId}/cost-bearers`)
      .set('Authorization', tech)
      .expect(403);
    // AUT-4587: who warranty and goodwill work is billed to needs the same permission.
    await api()
      .get(`/api/invoices/workshop-orders/${anyId}/payer-options`)
      .set('Authorization', tech)
      .expect(403);
    await api()
      .get('/api/finance/cost-bearer-payers')
      .set('Authorization', tech)
      .expect(403);
    // AUT-3911: the payer check at intake and closing without an invoice.
    await api()
      .get('/api/invoices/payer-availability?cost_bearer=WARRANTY')
      .set('Authorization', tech)
      .expect(403);
    await api()
      .post(`/api/invoices/workshop-orders/${anyId}/close-internal`)
      .set('Authorization', tech)
      .expect(403);
    for (const bearer of [tech, sales]) {
      await api()
        .put('/api/finance/cost-bearer-payers')
        .set('Authorization', bearer)
        .send(payload)
        .expect(403);
      await api()
        .delete(`/api/finance/cost-bearer-payers/${anyId}`)
        .set('Authorization', bearer)
        .expect(403);
    }
  });

  it('customer + warranty + internal lines give two invoices and an internal summary; both issue with their own number', async () => {
    await setFlag(true);
    await asAdmin(api().put('/api/finance/cost-bearer-payers'))
      .send({ cost_bearer: 'WARRANTY', payer_customer_id: importerId })
      .expect(200);

    const orderId = await completedOrder([
      { unitPrice: 100 },
      { costBearer: 'WARRANTY', unitPrice: 60 },
      { costBearer: 'INTERNAL', unitPrice: 40 },
    ]);
    const draft = await createDraft(orderId).expect(201);

    expect(draft.body.invoices).toHaveLength(2);
    expect(draft.body.internal_settlement).toEqual({
      lineCount: 1,
      totalNet: '40.00',
    });
    const stored = await prisma.invoice.findMany({
      where: { workshop_order_id: orderId },
      orderBy: { cost_bearer: 'asc' },
    });
    expect(stored.map((i) => [i.cost_bearer, i.customer_id])).toEqual([
      ['CUSTOMER', ordererId],
      ['WARRANTY', importerId],
    ]);

    const numbers = new Set<string | null>();
    for (const invoice of stored) {
      await asAdmin(api().patch(`/api/invoices/${invoice.id}/issue`)).expect(
        200,
      );
      const issued = await prisma.invoice.findFirstOrThrow({
        where: { id: invoice.id },
      });
      numbers.add(issued.invoice_number);
    }
    expect(numbers.size).toBe(2);
    expect(numbers.has(null)).toBe(false);

    // The same order cannot be split-invoiced twice.
    await createDraft(orderId).expect(400);
  });

  it('AUT-4062: a goodwill line with 50 % customer share gives two drafts of 50.00 net', async () => {
    await setFlag(true);
    await asAdmin(api().put('/api/finance/cost-bearer-payers'))
      .send({ cost_bearer: 'GOODWILL', payer_customer_id: importerId })
      .expect(200);
    const orderId = await completedOrder([{ unitPrice: 100 }]);
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { workshop_order_id: orderId },
      include: { line_items: true },
    });
    await asAdmin(
      api().patch(
        `/api/workshop/orders/${orderId}/tasks/${task.id}/line-items`,
      ),
    )
      .send({
        expectedLineItemsVersion: task.line_items_version,
        items: [
          {
            id: task.line_items[0].id,
            type: 'LABOR',
            itemNo: 'LAB-1',
            description: 'Labor 1',
            qty: 1,
            unitPrice: 100,
            costBearer: 'GOODWILL',
            customerSharePct: 50,
          },
        ],
      })
      .expect(200);

    await createDraft(orderId).expect(201);

    const drafts = await prisma.invoice.findMany({
      where: { workshop_order_id: orderId },
      orderBy: { cost_bearer: 'asc' },
    });
    expect(
      drafts.map((i) => [i.cost_bearer, i.status, i.total_net.toFixed(2)]),
    ).toEqual([
      ['CUSTOMER', 'DRAFT', '50.00'],
      ['GOODWILL', 'DRAFT', '50.00'],
    ]);
  });

  it('blocks invoicing when no payer is configured for the cost bearer', async () => {
    await setFlag(true);
    await prisma.costBearerPayer.deleteMany({
      where: { cost_bearer: 'GOODWILL' },
    });
    const orderId = await completedOrder([
      { unitPrice: 100 },
      { costBearer: 'GOODWILL', unitPrice: 50 },
    ]);
    const res = await createDraft(orderId);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('COST_BEARER_PAYER_MISSING');
  });

  it('AUT-2422: a customer draft is not issued or regenerated while a moved line has no draft of its own', async () => {
    await setFlag(true);
    await asAdmin(api().put('/api/finance/cost-bearer-payers'))
      .send({ cost_bearer: 'WARRANTY', payer_customer_id: importerId })
      .expect(200);
    const orderId = await completedOrder([
      { unitPrice: 100 },
      { unitPrice: 60 },
    ]);
    const draft = await createDraft(orderId).expect(201);
    const secondTask = await prisma.workshopTask.findFirstOrThrow({
      where: { workshop_order_id: orderId, title: 'Task 2' },
    });
    await asAdmin(
      api().patch(`/api/workshop/orders/${orderId}/tasks/${secondTask.id}`),
    )
      .send({ costBearer: 'WARRANTY' })
      .expect(200);

    const issue = await asAdmin(
      api().patch(`/api/invoices/${draft.body.id}/issue`),
    );
    expect(issue.status).toBe(409);
    expect(issue.body.code).toBe('INVOICE_DRAFT_STALE');
    expect(issue.body.changes.removed).toEqual(['Labor 2']);
    const regenerate = await asAdmin(
      api().patch(`/api/invoices/${draft.body.id}/regenerate`),
    );
    expect(regenerate.status).toBe(409);
    expect(regenerate.body.code).toBe('INVOICE_DRAFT_COST_BEARER_MISSING');
    expect(regenerate.body.missingCostBearers).toEqual(['WARRANTY']);

    const stored = await prisma.invoice.findFirstOrThrow({
      where: { id: draft.body.id },
      include: { items: true },
    });
    expect(stored.status).toBe('DRAFT');
    expect(stored.invoice_number).toBeNull();
    expect(stored.items).toHaveLength(2);
  });

  it('AUT-2422 role matrix: regenerate and discard are closed to roles without invoice.draft.create', async () => {
    const auth = app.get(AuthService);
    const tenant = {
      tenantId,
      firebaseUid: 'unused',
      email: 'unused@example.com',
      role: 'ADMIN',
    } as const;
    const accounting = await createMemberBearer(
      basePrisma,
      auth,
      tenant,
      'ACCOUNTING',
    );
    const draft = await createDraft(await completedOrder([{ unitPrice: 20 }]));
    const anyId = draft.body.id as string;
    for (const bearer of [accounting]) {
      await api()
        .patch(`/api/invoices/${anyId}/regenerate`)
        .set('Authorization', bearer)
        .expect(403);
      await api()
        .delete(`/api/invoices/${anyId}`)
        .set('Authorization', bearer)
        .expect(403);
    }
    expect(await prisma.invoice.count({ where: { id: anyId } })).toBe(1);
  });

  const costBearers = (orderId: string) =>
    asAdmin(api().get(`/api/invoices/workshop-orders/${orderId}/cost-bearers`));

  it('AUT-4047: shows the amount per cost bearer before the drafts and their status afterwards', async () => {
    await setFlag(true);
    for (const cost_bearer of ['WARRANTY', 'GOODWILL']) {
      await asAdmin(api().put('/api/finance/cost-bearer-payers'))
        .send({ cost_bearer, payer_customer_id: importerId })
        .expect(200);
    }
    const orderId = await completedOrder([
      { unitPrice: 100 },
      { costBearer: 'WARRANTY', unitPrice: 200 },
      { costBearer: 'GOODWILL', unitPrice: 300 },
      { costBearer: 'INTERNAL', unitPrice: 100 },
    ]);

    const before = await costBearers(orderId).expect(200);
    expect(before.body).toMatchObject({
      split_invoicing: true,
      internal_net: '100.00',
      groups: [
        { cost_bearer: 'CUSTOMER', total_gross: '120.00' },
        { cost_bearer: 'WARRANTY', total_gross: '240.00' },
        { cost_bearer: 'GOODWILL', total_gross: '360.00' },
      ],
    });
    expect(
      await prisma.invoice.count({ where: { workshop_order_id: orderId } }),
    ).toBe(0);

    const draft = await createDraft(orderId).expect(201);
    await asAdmin(api().patch(`/api/invoices/${draft.body.id}/issue`)).expect(
      200,
    );

    // The order itself names every invoice with its number and status.
    const after = await asAdmin(
      api().get(`/api/workshop/orders/${orderId}`),
    ).expect(200);
    const invoices = after.body.invoices as Array<{
      cost_bearer: string;
      status: string;
      draft_number?: string;
    }>;
    expect(invoices.map((i) => [i.cost_bearer, i.status]).sort()).toEqual([
      ['CUSTOMER', 'ISSUED'],
      ['GOODWILL', 'DRAFT'],
      ['WARRANTY', 'DRAFT'],
    ]);
    expect(invoices.every((i) => Boolean(i.draft_number))).toBe(true);
    const totals = await costBearers(orderId).expect(200);
    expect(
      (totals.body.groups as Array<{ total_gross: string }>).map(
        (g) => g.total_gross,
      ),
    ).toEqual(['120.00', '240.00', '360.00']);
  });

  it('AUT-4047: a missing payer is reported in the summary instead of failing it', async () => {
    await setFlag(true);
    await prisma.costBearerPayer.deleteMany({
      where: { cost_bearer: 'WARRANTY' },
    });
    const orderId = await completedOrder([
      { costBearer: 'WARRANTY', unitPrice: 50 },
    ]);
    const res = await costBearers(orderId).expect(200);
    expect(res.body.groups).toMatchObject([
      { cost_bearer: 'WARRANTY', total_gross: '60.00', payer_missing: true },
    ]);
  });

  it('AUT-4047: the summary of an unknown order is 404', async () => {
    await costBearers(randomUUID()).expect(404);
  });

  /** Invoices one goodwill labor line and issues the customer and the payer invoice. */
  async function issueGoodwillSplit(
    qty: number,
    unitPrice: number,
    customerSharePct: number,
  ) {
    await setFlag(true);
    await asAdmin(api().put('/api/finance/cost-bearer-payers'))
      .send({ cost_bearer: 'GOODWILL', payer_customer_id: importerId })
      .expect(200);
    const orderId = await completedOrder([{ unitPrice }]);
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { workshop_order_id: orderId },
      include: { line_items: true },
    });
    await prisma.workshopTaskLineItem.update({
      where: { id: task.line_items[0].id },
      data: {
        quantity: qty,
        cost_bearer: 'GOODWILL',
        customer_share_pct: customerSharePct,
      },
    });
    const draft = await createDraft(orderId).expect(201);
    expect(draft.body.invoices).toHaveLength(2);
    const ids = (draft.body.invoices as Array<{ id: string }>).map((i) => i.id);
    for (const id of ids) {
      await asAdmin(api().patch(`/api/invoices/${id}/issue`)).expect(200);
    }
    return prisma.invoice.findFirstOrThrow({ where: { id: ids[0] } });
  }

  /** KPI totals of the days around `around`, so that a run at midnight stays inside. */
  async function kpiTotals(around: Date) {
    const day = (offset: number) =>
      new Date(around.getTime() + offset * 86_400_000)
        .toISOString()
        .slice(0, 10);
    const site = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    const res = await asAdmin(api().get('/api/reports/workshop-kpis'))
      .query({
        siteId: site.id,
        from: day(-1),
        to: day(1),
        groupBy: 'mechanic',
      })
      .expect(200);
    return {
      hours: Number(res.body.totals.sold_hours),
      labor: Number(res.body.totals.labor_net_revenue),
    };
  }

  it.each([
    { qty: 2, unitPrice: 100, share: 50 },
    { qty: 3, unitPrice: 99.99, share: 33 },
  ])(
    'AUT-3940: $qty h x $unitPrice with $share % customer share count $qty sold hours at the shop rate',
    async ({ qty, unitPrice, share }) => {
      const before = await kpiTotals(new Date());

      const invoice = await issueGoodwillSplit(qty, unitPrice, share);
      const after = await kpiTotals(invoice.date);

      expect(after.hours - before.hours).toBeCloseTo(qty, 2);
      expect(after.labor - before.labor).toBeCloseTo(qty * unitPrice, 2);
    },
  );

  it('AUT-3940: a full credit on one of the two invoices keeps the order hours', async () => {
    const before = await kpiTotals(new Date());
    const invoice = await issueGoodwillSplit(2, 100, 50);
    const draft = await asAdmin(
      api().post(`/api/invoices/${invoice.id}/credit-notes`),
    )
      .send({
        date: invoice.date.toISOString().slice(0, 10),
        reason: 'Goodwill',
        mode: 'FULL',
      })
      .expect(201);
    await asAdmin(api().post(`/api/credit-notes/${draft.body.id}/finalize`))
      .send({ expectedVersion: 1, idempotencyKey: randomUUID() })
      .expect(201);

    const after = await kpiTotals(invoice.date);

    expect(after.hours - before.hours).toBeCloseTo(2, 2);
    expect(after.labor - before.labor).toBeCloseTo(100, 2);
  });

  describe('"Wer zahlt?" at intake (AUT-3911)', () => {
    async function orderFor(body: Record<string, unknown>) {
      const vehicle = await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          vin: `WVW${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`,
          make: 'VW',
          model: 'Golf',
          year: 2022,
          customer_id: ordererId,
        },
      });
      return asAdmin(api().post('/api/workshop/orders')).send({
        customerId: ordererId,
        vehicleId: vehicle.id,
        odometer: 1000,
        fuelLevel: 50,
        ...body,
      });
    }

    const addTask = (orderId: string) =>
      asAdmin(api().post(`/api/workshop/orders/${orderId}/tasks`))
        .send({ title: 'Turbolader' })
        .expect(201);

    const storedTask = (id: string) =>
      prisma.workshopTask.findFirstOrThrow({ where: { id } });

    const availability = (bearer: string) =>
      asAdmin(
        api().get(`/api/invoices/payer-availability?cost_bearer=${bearer}`),
      ).expect(200);

    it('gives new tasks the chosen payer and keeps each task changeable', async () => {
      await setFlag(true);
      const order = await orderFor({ defaultCostBearer: 'WARRANTY' });
      expect(order.status).toBe(201);
      const task = await addTask(order.body.id);
      expect((await storedTask(task.body.id)).cost_bearer).toBe('WARRANTY');

      await asAdmin(
        api().patch(
          `/api/workshop/orders/${order.body.id}/tasks/${task.body.id}`,
        ),
      )
        .send({ costBearer: 'CUSTOMER' })
        .expect(200);
      expect((await storedTask(task.body.id)).cost_bearer).toBe('CUSTOMER');
    });

    it('keeps the customer as payer when nothing is chosen', async () => {
      await setFlag(true);
      const order = await orderFor({});
      const task = await addTask(order.body.id);
      expect((await storedTask(task.body.id)).cost_bearer).toBe('CUSTOMER');
    });

    it("keeps a planned order's payer on takeover unless one is sent", async () => {
      await setFlag(true);
      const site = await prisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId },
      });
      const takeOver = async (sent: Record<string, unknown>) => {
        // Its own bay per booking, so the two appointments never overlap.
        const bay = await prisma.bay.create({
          data: {
            tenant_id: tenantId,
            site_id: site.id,
            name: `Bühne ${randomUUID()}`,
            is_active: true,
            sort_order: 1,
          },
        });
        const startAt = Date.now() + 86_400_000;
        const planned = await orderFor({
          status: 'SCHEDULED',
          bayId: bay.id,
          scheduledStartAt: new Date(startAt).toISOString(),
          scheduledEndAt: new Date(startAt + 3_600_000).toISOString(),
          defaultCostBearer: 'WARRANTY',
        });
        expect(planned.status).toBe(201);
        const { vehicle_id } = await prisma.workshopOrder.findFirstOrThrow({
          where: { id: planned.body.id, tenant_id: tenantId },
        });
        await asAdmin(api().post('/api/workshop/orders'))
          .send({
            customerId: ordererId,
            vehicleId: vehicle_id,
            scheduledOrderId: planned.body.id,
            odometer: 1000,
            fuelLevel: 50,
            ...sent,
          })
          .expect(201);
        return prisma.workshopOrder.findFirstOrThrow({
          where: { id: planned.body.id, tenant_id: tenantId },
        });
      };

      expect((await takeOver({})).default_cost_bearer).toBe('WARRANTY');
      expect(
        (await takeOver({ defaultCostBearer: 'CUSTOMER' })).default_cost_bearer,
      ).toBe('CUSTOMER');
    });

    it('refuses another payer while split invoicing is off', async () => {
      await setFlag(false);
      const order = await orderFor({ defaultCostBearer: 'WARRANTY' });
      expect(order.status).toBe(409);
      expect(order.body.code).toBe('SPLIT_INVOICING_DISABLED');
    });

    it('refuses an insurer as cost bearer', async () => {
      await setFlag(true);
      const order = await orderFor({ defaultCostBearer: 'INSURANCE' });
      expect(order.status).toBe(400);
    });

    it('says whether a payer is on file', async () => {
      await setFlag(true);
      await prisma.costBearerPayer.deleteMany({
        where: { cost_bearer: 'GOODWILL' },
      });
      expect((await availability('GOODWILL')).body).toEqual({
        status: 'MISSING',
      });
      await asAdmin(api().put('/api/finance/cost-bearer-payers'))
        .send({ cost_bearer: 'GOODWILL', payer_customer_id: importerId })
        .expect(200);
      expect((await availability('GOODWILL')).body).toEqual({ status: 'OK' });
      await asAdmin(
        api().get('/api/invoices/payer-availability?cost_bearer=INTERNAL'),
      ).expect(400);
    });

    const importerPaysWarranty = async () => {
      await setFlag(true);
      await asAdmin(api().put('/api/finance/cost-bearer-payers'))
        .send({ cost_bearer: 'WARRANTY', payer_customer_id: importerId })
        .expect(200);
    };

    it('names the payers in the order summary', async () => {
      await importerPaysWarranty();
      const orderId = await completedOrder([
        { unitPrice: 100 },
        { costBearer: 'WARRANTY', unitPrice: 60 },
      ]);
      const res = await asAdmin(
        api().get(`/api/invoices/workshop-orders/${orderId}/cost-bearers`),
      ).expect(200);
      expect(
        res.body.groups.map(
          (group: { cost_bearer: string; payer_names: string[] }) => [
            group.cost_bearer,
            group.payer_names,
          ],
        ),
      ).toEqual([
        ['CUSTOMER', [expect.any(String)]],
        ['WARRANTY', ['Synthetic Importer GmbH']],
      ]);
    });

    const closeInternal = (orderId: string) =>
      asAdmin(
        api().post(`/api/invoices/workshop-orders/${orderId}/close-internal`),
      );

    it('answers an internal-only draft with its own code and closes the order without an invoice', async () => {
      await setFlag(true);
      const orderId = await completedOrder([
        { costBearer: 'INTERNAL', unitPrice: 40 },
      ]);
      const draft = await createDraft(orderId).expect(400);
      expect(draft.body.code).toBe('WORKSHOP_ORDER_ONLY_INTERNAL_WORK');

      const closed = await closeInternal(orderId).expect(201);
      expect(closed.body).toEqual({ orderId, status: 'INVOICED' });
      const order = await prisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId },
      });
      expect(order.status).toBe('INVOICED');
      expect(
        await prisma.invoice.count({ where: { workshop_order_id: orderId } }),
      ).toBe(0);
      await closeInternal(orderId).expect(400);
    });

    it('does not close internal work without an invoice once split invoicing is off', async () => {
      await setFlag(true);
      const orderId = await completedOrder([
        { costBearer: 'INTERNAL', unitPrice: 80 },
      ]);
      await setFlag(false);
      const res = await closeInternal(orderId).expect(409);
      expect(res.body.code).toBe('SPLIT_INVOICING_DISABLED');
    });

    it('does not close an order that has work to invoice', async () => {
      await setFlag(true);
      const orderId = await completedOrder([
        { unitPrice: 100 },
        { costBearer: 'INTERNAL', unitPrice: 40 },
      ]);
      const res = await closeInternal(orderId).expect(409);
      expect(res.body.code).toBe('WORKSHOP_ORDER_NOT_ONLY_INTERNAL_WORK');
    });
  });

  describe('payer per task (AUT-4587)', () => {
    let insurerId: string;

    const payerOptions = (orderId: string) =>
      asAdmin(
        api().get(`/api/invoices/workshop-orders/${orderId}/payer-options`),
      );
    const putPayer = (body: Record<string, unknown>) =>
      asAdmin(api().put('/api/finance/cost-bearer-payers'))
        .send({ cost_bearer: 'WARRANTY', ...body })
        .expect(200);
    const patchTask = (orderId: string, taskId: string, body: object) =>
      asAdmin(
        api().patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`),
      ).send(body);
    const taskOf = (orderId: string, title: string) =>
      prisma.workshopTask.findFirstOrThrow({
        where: { workshop_order_id: orderId, title },
      });
    const issue = (invoiceId: string) =>
      asAdmin(api().patch(`/api/invoices/${invoiceId}/issue`)).expect(200);
    const warrantyInvoices = (orderId: string) =>
      prisma.invoice.findMany({
        where: { workshop_order_id: orderId, cost_bearer: 'WARRANTY' },
        orderBy: { total_net: 'asc' },
      });

    async function runningInsurerWarranty(orderId: string) {
      const order = await prisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId },
      });
      await prisma.vehicleParty.create({
        data: {
          tenant_id: tenantId,
          vehicle_id: order.vehicle_id,
          customer_id: insurerId,
          role: 'WARRANTY_PROVIDER',
        },
      });
    }

    beforeAll(async () => {
      const group = await prisma.laborPriceGroup.create({
        data: {
          tenant_id: tenantId,
          code: 'INS',
          name: 'Insurer rate',
          hourly_rate: 150,
        },
      });
      insurerId = (
        await prisma.customer.create({
          data: {
            tenant_id: tenantId,
            type: 'COMPANY',
            company_name: 'Synthetic Warranty Insurer AG',
            first_name: 'Synthetic',
            last_name: 'Insurer',
            email: `insurer-${randomUUID()}@insurer.example`,
            address_street: 'Versichererweg 2',
            address_zip: '1010',
            address_city: 'Wien',
            address_country: 'AT',
            payment_terms_days: 14,
            labor_price_group_id: group.id,
          },
        })
      ).id;
    });

    beforeEach(async () => {
      await setFlag(true);
      await prisma.costBearerPayer.deleteMany({
        where: { tenant_id: tenantId },
      });
    });

    it('proposes the insurer of the running vehicle warranty, not the manufacturer, and bills it at its rate', async () => {
      await putPayer({ payer_customer_id: importerId });
      const orderId = await completedOrder([
        { costBearer: 'WARRANTY', unitPrice: 100 },
      ]);
      await runningInsurerWarranty(orderId);

      const options = await payerOptions(orderId).expect(200);
      expect(options.body.task_proposals[0]).toEqual({
        task_id: expect.any(String),
        cost_bearer: 'WARRANTY',
        payer_customer_id: insurerId,
        payer_name: 'Synthetic Warranty Insurer AG',
        source: 'VEHICLE_WARRANTY',
      });
      await createDraft(orderId).expect(201);
      const [invoice] = await warrantyInvoices(orderId);
      expect(invoice.customer_id).toBe(insurerId);
      expect(Number(invoice.total_net)).toBe(150);
    });

    it('bills a manufacturer task and an insurer task on two invoices and fixes the payer once issued', async () => {
      await putPayer({ payer_customer_id: importerId });
      await asAdmin(api().patch(`/api/customers/${insurerId}`))
        .send({ is_warranty_payer: true })
        .expect(200);
      const orderId = await completedOrder([
        { costBearer: 'WARRANTY', unitPrice: 100 },
        { costBearer: 'WARRANTY', unitPrice: 100 },
      ]);
      const insurerTask = await taskOf(orderId, 'Task 2');
      await patchTask(orderId, insurerTask.id, {
        payerCustomerId: insurerId,
      }).expect(200);

      const options = await payerOptions(orderId).expect(200);
      expect(options.body.possible_payers).toEqual([
        { id: insurerId, name: 'Synthetic Warranty Insurer AG' },
      ]);
      expect(options.body.task_payers).toEqual([
        {
          task_id: insurerTask.id,
          payer_customer_id: insurerId,
          payer_name: 'Synthetic Warranty Insurer AG',
        },
      ]);

      await createDraft(orderId).expect(201);
      const drafts = await warrantyInvoices(orderId);
      expect(drafts.map((i) => [i.customer_id, Number(i.total_net)])).toEqual([
        [importerId, 100],
        [insurerId, 150],
      ]);
      const summary = await costBearers(orderId).expect(200);
      expect(summary.body.groups).toMatchObject([
        { cost_bearer: 'WARRANTY', total_net: '250.00', payer_missing: false },
      ]);

      await issue(drafts[0].id);
      const manufacturerTask = await taskOf(orderId, 'Task 1');
      const locked = await patchTask(orderId, manufacturerTask.id, {
        payerCustomerId: insurerId,
      });
      expect(locked.status).toBe(409);
      expect(locked.body.code).toBe('WORKSHOP_TASK_PAYER_INVOICED');
      await issue(drafts[1].id);

      const order = await prisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId },
      });
      expect(order.status).toBe('INVOICED');
    });

    it('a draft is refused once another payer is chosen on the task', async () => {
      await putPayer({ payer_customer_id: importerId });
      const orderId = await completedOrder([
        { costBearer: 'WARRANTY', unitPrice: 100 },
      ]);
      const draft = await createDraft(orderId).expect(201);
      const task = await taskOf(orderId, 'Task 1');
      await patchTask(orderId, task.id, {
        payerCustomerId: insurerId,
      }).expect(200);

      const res = await asAdmin(
        api().patch(`/api/invoices/${draft.body.id}/issue`),
      );
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INVOICE_DRAFT_PAYER_CHANGED');
    });

    /** Task 1 proposed (manufacturer), Task 2 with the insurer chosen; both drafts created. */
    async function twoPayerDrafts() {
      await putPayer({ payer_customer_id: importerId });
      const orderId = await completedOrder([
        { costBearer: 'WARRANTY', unitPrice: 100 },
        { costBearer: 'WARRANTY', unitPrice: 100 },
      ]);
      const insurerTask = await taskOf(orderId, 'Task 2');
      await patchTask(orderId, insurerTask.id, {
        payerCustomerId: insurerId,
      }).expect(200);
      await createDraft(orderId).expect(201);
      const [manufacturer, insurer] = await warrantyInvoices(orderId);
      return { orderId, manufacturer, insurer };
    }
    const statusOf = async (orderId: string) =>
      (await prisma.workshopOrder.findFirstOrThrow({ where: { id: orderId } }))
        .status;

    it('creates the discarded draft of the proposed payer again and issues both', async () => {
      const { orderId, manufacturer, insurer } = await twoPayerDrafts();
      await asAdmin(api().delete(`/api/invoices/${manufacturer.id}`)).expect(
        200,
      );

      await createDraft(orderId).expect(201);
      const [again] = await warrantyInvoices(orderId);
      expect(again.customer_id).toBe(importerId);
      await issue(again.id);
      await issue(insurer.id);
      expect(await statusOf(orderId)).toBe('INVOICED');
    });

    it('issues the second invoice after the setting changed once the first was issued', async () => {
      const { orderId, manufacturer, insurer } = await twoPayerDrafts();
      await issue(manufacturer.id);
      await putPayer({ payer_customer_id: ordererId });

      await issue(insurer.id);
      expect(await statusOf(orderId)).toBe('INVOICED');
    });

    it('bills the open task to the already invoiced payer after its payer was reset', async () => {
      const { orderId, manufacturer, insurer } = await twoPayerDrafts();
      await issue(manufacturer.id);
      const task = await taskOf(orderId, 'Task 2');
      await patchTask(orderId, task.id, { payerCustomerId: null }).expect(200);
      await asAdmin(api().delete(`/api/invoices/${insurer.id}`)).expect(200);

      await createDraft(orderId).expect(201);
      const invoices = await warrantyInvoices(orderId);
      expect(invoices.map((i) => i.customer_id)).toEqual([
        importerId,
        importerId,
      ]);
      await issue(invoices.find((i) => i.id !== manufacturer.id)!.id);
      expect(await statusOf(orderId)).toBe('INVOICED');
    });

    it('bills the open task to the insurer after a warranty moved the issued task to it too', async () => {
      const { orderId, manufacturer, insurer } = await twoPayerDrafts();
      await issue(manufacturer.id);
      await runningInsurerWarranty(orderId);
      await asAdmin(api().delete(`/api/invoices/${insurer.id}`)).expect(200);

      await createDraft(orderId).expect(201);
      const open = (await warrantyInvoices(orderId)).find(
        (i) => i.status === 'DRAFT',
      )!;
      expect(open.customer_id).toBe(insurerId);
      await issue(open.id);
      expect(await statusOf(orderId)).toBe('INVOICED');
    });

    it('refuses a draft once a warranty is stored later', async () => {
      await putPayer({ payer_customer_id: importerId });
      const orderId = await completedOrder([
        { costBearer: 'WARRANTY', unitPrice: 100 },
      ]);
      const draft = await createDraft(orderId).expect(201);
      await runningInsurerWarranty(orderId);

      for (const action of ['issue', 'regenerate']) {
        const res = await asAdmin(
          api().patch(`/api/invoices/${draft.body.id}/${action}`),
        );
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('INVOICE_DRAFT_PAYER_CHANGED');
      }
    });

    it('takes the company and brand setting before the brand setting', async () => {
      const brand = await prisma.brand.create({
        data: {
          tenant_id: tenantId,
          name: 'Synthetic Make',
          normalized_name: 'synthetic make',
          isVehicleMake: true,
        },
      });
      const orderId = await completedOrder([
        { costBearer: 'WARRANTY', unitPrice: 100 },
      ]);
      const order = await prisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId },
        include: { site: true },
      });
      await prisma.vehicle.update({
        where: { id: order.vehicle_id },
        data: { make_brand_id: brand.id },
      });
      await putPayer({ brand_id: brand.id, payer_customer_id: importerId });
      await putPayer({
        legal_entity_id: order.site!.legal_entity_id,
        payer_customer_id: ordererId,
      });

      const byBrand = await payerOptions(orderId).expect(200);
      expect(byBrand.body.task_proposals[0].payer_customer_id).toBe(importerId);

      await putPayer({
        brand_id: brand.id,
        legal_entity_id: order.site!.legal_entity_id,
        payer_customer_id: insurerId,
      });
      const byCompany = await payerOptions(orderId).expect(200);
      expect(byCompany.body.task_proposals[0]).toMatchObject({
        payer_customer_id: insurerId,
        source: 'SETTING',
      });
    });

    it('says at the selection that no payer is found', async () => {
      const orderId = await completedOrder([
        { costBearer: 'WARRANTY', unitPrice: 100 },
      ]);
      const res = await payerOptions(orderId).expect(200);
      expect(res.body.task_proposals).toEqual([
        {
          task_id: expect.any(String),
          cost_bearer: 'WARRANTY',
          payer_customer_id: null,
          payer_name: null,
          source: null,
        },
      ]);
      await payerOptions(randomUUID()).expect(404);
    });
  });

  describe('warranty claim per invoice line (AUT-4656)', () => {
    const migration = join(
      dirname(fileURLToPath(import.meta.url)),
      '../prisma/migrations/20270105100000_aut4656_invoice_line_warranty_claim/migration.sql',
    );

    const linesOf = (orderId: string) =>
      prisma.workshopTaskLineItem.findMany({
        where: { workshop_task: { workshop_order_id: orderId } },
        orderBy: { item_no: 'asc' },
      });
    const claimFor = async (orderId: string, lineItemIds: string[]) =>
      (
        await asAdmin(
          api().post(`/api/workshop/orders/${orderId}/warranty-claims`),
        )
          .send({ type: 'GARANTIE', lineItemIds })
          .expect(201)
      ).body.id as string;
    const invoicesOf = (orderId: string) =>
      prisma.invoice.findMany({
        where: { workshop_order_id: orderId },
        include: { items: { orderBy: { position: 'asc' } } },
        orderBy: [{ cost_bearer: 'asc' }, { total_net: 'asc' }],
      });
    const linksOf = async (orderId: string) =>
      (await invoicesOf(orderId)).map((invoice) => ({
        bearer: invoice.cost_bearer,
        claim: invoice.warranty_claim_id,
        lines: invoice.items.map((item) => item.warranty_claim_id),
      }));
    const issue = (invoiceId: string) =>
      asAdmin(api().patch(`/api/invoices/${invoiceId}/issue`)).expect(200);
    const costBearerSummary = (orderId: string) =>
      asAdmin(
        api().get(`/api/invoices/workshop-orders/${orderId}/cost-bearers`),
      ).expect(200);

    /** An order with two warranty damage cases of 100 and 200 EUR, each with its own claim. */
    async function twoCases() {
      const orderId = await completedOrder([
        { costBearer: 'WARRANTY', unitPrice: 100 },
        { costBearer: 'WARRANTY', unitPrice: 200 },
      ]);
      const [first, second] = await linesOf(orderId);
      return {
        orderId,
        claims: [
          await claimFor(orderId, [first.id]),
          await claimFor(orderId, [second.id]),
        ],
      };
    }

    /** Puts the order's vehicle on a brand that wants one invoice per claim, or not. */
    async function brandSetting(orderId: string, invoicePerClaim: boolean) {
      const name = `Claim Make ${randomUUID().slice(0, 8)}`;
      const brand = await prisma.brand.create({
        data: {
          tenant_id: tenantId,
          name,
          normalized_name: name.toLowerCase(),
          isVehicleMake: true,
        },
      });
      const order = await prisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId },
      });
      await prisma.vehicle.update({
        where: { id: order.vehicle_id },
        data: { make_brand_id: brand.id },
      });
      await asAdmin(api().put(`/api/workshop/warranty-settings/${brand.id}`))
        .send({
          invoicePerClaim,
          fields: [{ key: 'causingPart', required: false }],
          shares: {},
          maxAmounts: {},
        })
        .expect(200);
    }

    beforeEach(async () => {
      await setFlag(true);
      await prisma.costBearerPayer.deleteMany({
        where: { tenant_id: tenantId },
      });
      for (const cost_bearer of ['WARRANTY', 'GOODWILL']) {
        await asAdmin(api().put('/api/finance/cost-bearer-payers'))
          .send({ cost_bearer, payer_customer_id: importerId })
          .expect(200);
      }
    });

    it('links a line whose task was on warranty before the claim existed, also after the draft', async () => {
      const orderId = await completedOrder([
        { costBearer: 'WARRANTY', unitPrice: 100 },
      ]);
      expect(
        (await costBearerSummary(orderId)).body.warranty_lines_without_claim,
      ).toBe(1);
      const draft = await createDraft(orderId).expect(201);
      expect(await linksOf(orderId)).toEqual([
        { bearer: 'WARRANTY', claim: null, lines: [null] },
      ]);

      const [line] = await linesOf(orderId);
      const claimId = await claimFor(orderId, [line.id]);
      expect(
        (await costBearerSummary(orderId)).body.warranty_lines_without_claim,
      ).toBe(0);
      await issue(draft.body.id);

      expect(await linksOf(orderId)).toEqual([
        { bearer: 'WARRANTY', claim: claimId, lines: [claimId] },
      ]);
    });

    it('issues a warranty line without a claim: the hint does not block', async () => {
      const orderId = await completedOrder([
        { costBearer: 'WARRANTY', unitPrice: 100 },
      ]);
      const draft = await createDraft(orderId).expect(201);

      await issue(draft.body.id);

      expect(
        (await costBearerSummary(orderId)).body.warranty_lines_without_claim,
      ).toBe(0);
    });

    it('links a line with its own payer on a task of the customer', async () => {
      const orderId = await completedOrder([{ unitPrice: 100 }]);
      const [line] = await linesOf(orderId);
      await prisma.workshopTaskLineItem.update({
        where: { id: line.id },
        data: { cost_bearer: 'WARRANTY' },
      });
      const claimId = await claimFor(orderId, [line.id]);

      await createDraft(orderId).expect(201);

      expect(await linksOf(orderId)).toEqual([
        { bearer: 'WARRANTY', claim: claimId, lines: [claimId] },
      ]);
    });

    it('keeps both claims of one payer on one invoice by default', async () => {
      const { orderId, claims } = await twoCases();

      const draft = await createDraft(orderId).expect(201);

      expect(await linksOf(orderId)).toEqual([
        { bearer: 'WARRANTY', claim: null, lines: claims },
      ]);
      await issue(draft.body.id);
    });

    it('AUT-4228: an issued invoice freezes both references and claim and invoice name each other', async () => {
      const { orderId, claims } = await twoCases();
      for (const [index, id] of claims.entries()) {
        await asAdmin(
          api().patch(`/api/workshop/orders/${orderId}/warranty-claims/${id}`),
        )
          .send({ externalReference: `HER-${index + 1}` })
          .expect(200);
      }
      const claimRead = () =>
        asAdmin(
          api().get(
            `/api/workshop/orders/${orderId}/warranty-claims/${claims[0]}`,
          ),
        ).expect(200);
      expect((await claimRead()).body.invoices).toEqual([]);
      const draft = await createDraft(orderId).expect(201);

      await issue(draft.body.id);

      const read = await asAdmin(
        api().get(`/api/sales/invoices/${draft.body.id}`),
      ).expect(200);
      const expected = claims.map((id, index) => ({
        id,
        type: 'GARANTIE',
        external_reference: `HER-${index + 1}`,
      }));
      expect(read.body.warranty_claims).toEqual(expected);
      const stored = await prisma.invoice.findFirstOrThrow({
        where: { id: draft.body.id },
      });
      expect(stored.snapshot).toMatchObject({
        warranty_claims: expected,
        items: claims.map((id) => ({ warranty_claim_id: id })),
      });
      const invoices = [
        {
          id: draft.body.id,
          number: stored.invoice_number,
          status: stored.status,
        },
      ];
      expect((await claimRead()).body.invoices).toEqual(invoices);
      // The editor caches the answer of a save, so it has to name the invoice as well.
      const saved = await asAdmin(
        api().patch(
          `/api/workshop/orders/${orderId}/warranty-claims/${claims[0]}`,
        ),
      )
        .send({ externalReference: 'HER-1b' })
        .expect(200);
      expect(saved.body.invoices).toEqual(invoices);
    });

    it('AUT-4228: a claim created after the draft is on the issued document', async () => {
      const orderId = await completedOrder([
        { costBearer: 'WARRANTY', unitPrice: 100 },
      ]);
      const draft = await createDraft(orderId).expect(201);
      const [line] = await linesOf(orderId);
      const claimId = await claimFor(orderId, [line.id]);

      await issue(draft.body.id);

      const stored = await prisma.invoice.findFirstOrThrow({
        where: { id: draft.body.id },
      });
      expect(stored.snapshot).toMatchObject({
        warranty_claims: [{ id: claimId }],
        items: [{ warranty_claim_id: claimId }],
      });
    });

    /** A warranty draft already linked to a claim of its one line. */
    async function draftWithClaim() {
      const orderId = await completedOrder([
        { costBearer: 'WARRANTY', unitPrice: 100 },
      ]);
      const [line] = await linesOf(orderId);
      const claimId = await claimFor(orderId, [line.id]);
      const draft = await createDraft(orderId).expect(201);
      return { orderId, lineId: line.id, claimId, draftId: draft.body.id };
    }

    const snapshotOf = async (invoiceId: string) =>
      (await prisma.invoice.findFirstOrThrow({ where: { id: invoiceId } }))
        .snapshot as {
        warranty_claims?: Array<{ id: string }>;
        items: Array<{ warranty_claim_id?: string }>;
      };

    it('AUT-4228: a claim replaced after the draft is not on the issued document', async () => {
      const { orderId, lineId, claimId, draftId } = await draftWithClaim();
      await prisma.warrantyClaim.update({
        where: { id: claimId },
        data: { status: 'CLOSED' },
      });
      const nextClaimId = await claimFor(orderId, [lineId]);

      await issue(draftId);

      const snapshot = await snapshotOf(draftId);
      expect(snapshot.warranty_claims?.map((claim) => claim.id)).toEqual([
        nextClaimId,
      ]);
      expect(snapshot.items[0].warranty_claim_id).toBe(nextClaimId);
    });

    it('AUT-4228: a line removed from its claim after the draft issues without the claim', async () => {
      const { orderId, claimId, draftId } = await draftWithClaim();
      await asAdmin(
        api().patch(
          `/api/workshop/orders/${orderId}/warranty-claims/${claimId}`,
        ),
      )
        .send({ lineItemIds: [] })
        .expect(200);

      await issue(draftId);

      const snapshot = await snapshotOf(draftId);
      expect(snapshot.warranty_claims).toBeUndefined();
      expect(snapshot.items[0].warranty_claim_id).toBeUndefined();
    });

    it('bills one invoice per claim when the brand asks for it, with the same sum', async () => {
      const { orderId, claims } = await twoCases();
      await brandSetting(orderId, true);
      const summary = await costBearerSummary(orderId);
      expect(summary.body.groups).toMatchObject([
        { cost_bearer: 'WARRANTY', total_net: '300.00' },
      ]);

      await createDraft(orderId).expect(201);

      const invoices = await invoicesOf(orderId);
      expect(invoices.map((i) => Number(i.total_net))).toEqual([100, 200]);
      expect(await linksOf(orderId)).toEqual(
        claims.map((claim) => ({
          bearer: 'WARRANTY',
          claim,
          lines: [claim],
        })),
      );
      await asAdmin(
        api().patch(`/api/invoices/${invoices[0].id}/regenerate`),
      ).expect(200);
      for (const invoice of invoices) await issue(invoice.id);
      const order = await prisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId },
      });
      expect(order.status).toBe('INVOICED');
    });

    it('creates the discarded draft of one claim again beside the other one', async () => {
      const { orderId, claims } = await twoCases();
      await brandSetting(orderId, true);
      await createDraft(orderId).expect(201);
      const [first] = await invoicesOf(orderId);
      await asAdmin(api().delete(`/api/invoices/${first.id}`)).expect(200);

      await createDraft(orderId).expect(201);

      expect((await linksOf(orderId)).map((i) => i.claim)).toEqual(claims);
    });

    it('bills new work on an own draft after "one invoice per claim" was switched off', async () => {
      const { orderId, claims } = await twoCases();
      await brandSetting(orderId, true);
      await createDraft(orderId).expect(201);
      const [first] = await invoicesOf(orderId);
      await asAdmin(api().delete(`/api/invoices/${first.id}`)).expect(200);
      const order = await prisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId },
        include: { vehicle: true },
      });
      await prisma.warrantyBrandSetting.deleteMany({
        where: { brand_id: order.vehicle.make_brand_id! },
      });

      await createDraft(orderId).expect(201);

      const drafts = await invoicesOf(orderId);
      expect(drafts.map((i) => [i.claim_group, i.warranty_claim_id])).toEqual([
        [null, claims[0]],
        [claims[1], claims[1]],
      ]);
      for (const invoice of drafts) await issue(invoice.id);
    });

    it('splits a shared goodwill line: the payer part has the claim, the customer part none', async () => {
      const orderId = await completedOrder([{ unitPrice: 100 }]);
      const [line] = await linesOf(orderId);
      await prisma.workshopTaskLineItem.update({
        where: { id: line.id },
        data: { cost_bearer: 'GOODWILL', customer_share_pct: 40 },
      });
      const claimId = await claimFor(orderId, [line.id]);

      const draft = await createDraft(orderId).expect(201);

      expect(await linksOf(orderId)).toEqual([
        { bearer: 'CUSTOMER', claim: null, lines: [null] },
        { bearer: 'GOODWILL', claim: claimId, lines: [claimId] },
      ]);
      for (const invoice of draft.body.invoices as Array<{ id: string }>) {
        await issue(invoice.id);
      }
      expect((await linksOf(orderId))[0].lines).toEqual([null]);
    });

    it('fills existing invoice lines only where one claim is possible', async () => {
      const { orderId, claims } = await twoCases();
      await createDraft(orderId).expect(201);
      const [invoice] = await invoicesOf(orderId);
      await prisma.invoiceItem.updateMany({
        where: { invoice_id: invoice.id },
        data: { warranty_claim_id: null },
      });
      // The second line also sits in an older, closed claim: which one paid is unknown.
      const [, second] = await linesOf(orderId);
      await prisma.warrantyClaim.update({
        where: { id: claims[1] },
        data: { status: 'CLOSED' },
      });
      await claimFor(orderId, [second.id]);
      const backfill = readFileSync(migration, 'utf8');

      await prisma.$executeRawUnsafe(
        backfill.slice(backfill.indexOf('UPDATE "invoice_items"')),
      );

      expect((await linksOf(orderId))[0].lines).toEqual([claims[0], null]);
    });
  });
});
