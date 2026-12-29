import { randomUUID } from 'node:crypto';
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

/** Customer: part 100, labor 100/h. Warranty payer: part cost 80 + 15 % = 92, labor 70/h. */
describe('Prices of the new payer on a payer change (AUT-4749, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let token: string;
  let ordererId: string;
  let partId: string;

  const api = () => request(app.getHttpServer());
  const asAdmin = (req: request.Test) =>
    req.set('Authorization', `Bearer ${token}`);

  type Line = {
    id: string;
    type: string;
    unit_price: string;
    price_source: string | null;
    line_discount_value: string | null;
  };

  async function newOrder(customerId = ordererId) {
    const order = await createOrderForNewVehicle({
      app,
      prisma,
      tenantId,
      token,
      customerId,
    });
    return order.body.id as string;
  }

  async function newTask(
    orderId: string,
    items: Array<Record<string, unknown>>,
    costBearer?: string,
  ) {
    const task = await asAdmin(
      api().post(`/api/workshop/orders/${orderId}/tasks`),
    )
      .send({ title: 'Repair' })
      .expect(201);
    const taskId = task.body.id as string;
    if (costBearer) {
      await patchTask(orderId, taskId, { costBearer }).expect(200);
    }
    await asAdmin(
      api().patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`),
    )
      .send({ expectedLineItemsVersion: 0, items })
      .expect(200);
    return taskId;
  }

  const part = (extra: Record<string, unknown> = {}) => ({
    type: 'PART',
    itemNo: 'PAD-4749',
    description: 'Brake pad',
    qty: 1,
    unitPrice: 100,
    catalogItemId: partId,
    priceSource: 'COMMON_PRICE',
    ...extra,
  });
  const labor = (unitPrice = 100) => ({
    type: 'LABOR',
    itemNo: 'LAB-4749',
    description: 'Replace pads',
    qty: 2,
    unitPrice,
  });

  const patchTask = (orderId: string, taskId: string, body: object) =>
    asAdmin(
      api().patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`),
    ).send(body);

  const preview = (orderId: string, taskId: string, body: object) =>
    asAdmin(
      api().post(
        `/api/workshop/orders/${orderId}/tasks/${taskId}/price-change/preview`,
      ),
    ).send(body);

  const undo = (orderId: string, taskId: string, changeId: string) =>
    asAdmin(
      api().post(
        `/api/workshop/orders/${orderId}/tasks/${taskId}/price-change/undo`,
      ),
    ).send({ changeId });

  /** Preview, then change the payer with the given answer. */
  async function change(
    orderId: string,
    taskId: string,
    costBearer: string,
    choice: 'NEW' | 'KEEP',
    recalculateManual = false,
  ) {
    const shown = await preview(orderId, taskId, { costBearer }).expect(200);
    const changeId = randomUUID();
    await patchTask(orderId, taskId, {
      costBearer,
      priceDecision: {
        choice,
        recalculateManual,
        state: shown.body.state,
        changeId,
      },
    }).expect(200);
    return { changeId, shown: shown.body };
  }

  async function lines(taskId: string) {
    const rows = await prisma.workshopTaskLineItem.findMany({
      where: { workshop_task_id: taskId },
      orderBy: { type: 'asc' },
    });
    return rows.map((row): Line => ({
      id: row.id,
      type: row.type,
      unit_price: row.unit_price.toFixed(2),
      price_source: row.price_source,
      line_discount_value: row.line_discount_value?.toFixed(2) ?? null,
    }));
  }
  const prices = async (taskId: string) =>
    Object.fromEntries(
      (await lines(taskId)).map((line) => [line.type, line.unit_price]),
    );

  async function invoicePrices(orderId: string, taskId: string) {
    // The part counts as handed out, so the task can be finished.
    await prisma.workshopTaskLineItem.updateMany({
      where: { workshop_task_id: taskId, type: 'PART' },
      data: { part_execution_status: 'CONSUMED' },
    });
    await patchTask(orderId, taskId, { status: 'DONE' }).expect(200);
    await asAdmin(api().post('/api/invoices/drafts'))
      .send({ workshopOrderId: orderId })
      .expect(201);
    const items = await prisma.invoiceItem.findMany({
      where: { workshop_task_line_item: { workshop_task_id: taskId } },
    });
    return items.map((item) => item.unit_price.toFixed(2)).sort();
  }

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    const tenant = await createTestTenant(basePrisma, 'aut-4749');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    token = createTestAuthToken(auth, tenant);
    await seedReadySellerAndAccountingProfile(basePrisma, tenantId);
    ordererId = (await seedInvoiceReadyCustomer(basePrisma, tenantId)).id;
    const payerId = (await seedInvoiceReadyCustomer(basePrisma, tenantId)).id;

    const rate = (code: string, hourly: number) =>
      prisma.laborPriceGroup.create({
        data: {
          tenant_id: tenantId,
          code,
          name: code,
          hourly_rate: hourly,
        },
      });
    const customerRate = await rate('CUST', 100);
    const warrantyRate = await rate('WARR', 70);
    await prisma.customer.update({
      where: { id: ordererId },
      data: { labor_price_group_id: customerRate.id },
    });
    const partsGroup = await prisma.partsPriceGroup.create({
      data: { tenant_id: tenantId, code: 'WARR', name: 'Warranty' },
    });
    await prisma.partsPriceRule.create({
      data: {
        tenant_id: tenantId,
        group_id: partsGroup.id,
        sequence: 1,
        name: 'Cost plus 15',
        basis: 'COST',
        markup_percent: 15,
      },
    });
    partId = (
      await prisma.catalogItem.create({
        data: {
          tenant_id: tenantId,
          sku: 'PAD-4749',
          name: 'Brake pad',
          cost_price: 80,
          retail_price: 100,
        },
      })
    ).id;
    await asAdmin(api().get('/api/finance/settings')).expect(200);
    await prisma.financeSettings.updateMany({
      data: { split_invoicing_enabled: true },
    });
    await prisma.costBearerPayer.create({
      data: {
        tenant_id: tenantId,
        cost_bearer: 'GOODWILL',
        payer_customer_id: payerId,
        labor_price_group_id: (await rate('GOOD', 60)).id,
      },
    });
    await prisma.costBearerPayer.create({
      data: {
        tenant_id: tenantId,
        cost_bearer: 'WARRANTY',
        payer_customer_id: payerId,
        labor_price_group_id: warrantyRate.id,
        parts_price_group_id: partsGroup.id,
      },
    });
  });

  afterAll(async () => {
    if (basePrisma && tenantId)
      await cleanupTestTenantGraph(basePrisma, tenantId);
    if (app) await teardownTestApp(app);
  });

  /** Saves the one labor line as the order page does: with the price it shows. */
  async function saveLaborLine(
    orderId: string,
    taskId: string,
    payer: { costBearer: string | null; customerSharePct: number | null },
  ) {
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { id: taskId },
      include: { line_items: true },
    });
    const line = task.line_items[0];
    await asAdmin(
      api().patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`),
    )
      .send({
        expectedLineItemsVersion: task.line_items_version,
        items: [
          { ...labor(Number(line.unit_price)), id: line.id, ...payer },
        ],
      })
      .expect(200);
  }

  it('AUT-4062: Kulanz and then 50 % bills the customer at the shop rate and goodwill at its rate', async () => {
    const orderId = await newOrder();
    const taskId = await newTask(orderId, [labor()]);

    await saveLaborLine(orderId, taskId, {
      costBearer: 'GOODWILL',
      customerSharePct: null,
    });
    expect(await prices(taskId)).toEqual({ LABOR: '60.00' });
    await saveLaborLine(orderId, taskId, {
      costBearer: 'GOODWILL',
      customerSharePct: 50,
    });
    expect(await prices(taskId)).toEqual({ LABOR: '100.00' });

    await patchTask(orderId, taskId, { status: 'DONE' }).expect(200);
    await asAdmin(api().post('/api/invoices/drafts'))
      .send({ workshopOrderId: orderId })
      .expect(201);
    const drafts = await prisma.invoice.findMany({
      where: { workshop_order_id: orderId },
      orderBy: { cost_bearer: 'asc' },
    });
    expect(
      drafts.map((i) => [i.cost_bearer, i.total_net.toFixed(2)]),
    ).toEqual([
      ['CUSTOMER', '100.00'],
      ['GOODWILL', '60.00'],
    ]);
  });

  it('AUT-4062: a line moved to Garantie and back to Kunde has the shop rate again', async () => {
    const orderId = await newOrder();
    const taskId = await newTask(orderId, [labor()]);

    await saveLaborLine(orderId, taskId, {
      costBearer: 'WARRANTY',
      customerSharePct: null,
    });
    expect(await prices(taskId)).toEqual({ LABOR: '70.00' });
    await saveLaborLine(orderId, taskId, {
      costBearer: null,
      customerSharePct: null,
    });

    expect(await prices(taskId)).toEqual({ LABOR: '100.00' });
  });

  it('shows old and new price per line and the new total, then takes them over into order and invoice', async () => {
    const orderId = await newOrder();
    const taskId = await newTask(orderId, [part(), labor()]);

    const { shown } = await change(orderId, taskId, 'WARRANTY', 'NEW');
    expect(
      shown.lines
        .map((line: Record<string, string>) => [
          line.itemNo,
          line.oldUnitPrice,
          line.newUnitPrice,
        ])
        .sort(),
    ).toEqual([
      ['LAB-4749', '100.00', '70.00'],
      ['PAD-4749', '100.00', '92.00'],
    ]);
    expect([shown.oldTotal, shown.newTotal]).toEqual(['300.00', '232.00']);
    expect(await prices(taskId)).toEqual({ PART: '92.00', LABOR: '70.00' });
    expect(await invoicePrices(orderId, taskId)).toEqual(['70.00', '92.00']);
  });

  it('keeps the old prices in order and invoice when the user keeps them', async () => {
    const orderId = await newOrder();
    const taskId = await newTask(orderId, [part(), labor()]);

    await change(orderId, taskId, 'WARRANTY', 'KEEP');

    expect(await prices(taskId)).toEqual({ PART: '100.00', LABOR: '100.00' });
    expect(await invoicePrices(orderId, taskId)).toEqual(['100.00', '100.00']);
  });

  it('determines the customer prices again on the way back', async () => {
    const orderId = await newOrder();
    const taskId = await newTask(orderId, [part(), labor()]);
    await change(orderId, taskId, 'WARRANTY', 'NEW');

    await change(orderId, taskId, 'CUSTOMER', 'NEW');

    expect(await prices(taskId)).toEqual({ PART: '100.00', LABOR: '100.00' });
  });

  it('proposes the approved estimate price on the way back to the customer', async () => {
    const orderId = await newOrder();
    const taskId = await newTask(orderId, [part(), labor()]);
    await change(orderId, taskId, 'WARRANTY', 'NEW');
    const partLine = (await lines(taskId)).find(
      (line) => line.type === 'PART',
    )!;
    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId },
    });
    const estimate = await prisma.workshopEstimate.create({
      data: {
        tenant_id: tenantId,
        site_id: order.site_id!,
        workshop_order_id: orderId,
        estimate_number: `KVA-${randomUUID()}`,
        year: order.createdAt.getUTCFullYear(),
      },
    });
    await prisma.workshopEstimateVersion.create({
      data: {
        tenant_id: tenantId,
        estimate_id: estimate.id,
        version: 1,
        status: 'APPROVED',
        snapshot: {
          lines: [{ source_line_id: partLine.id, unit_price: '95.00' }],
        },
      },
    });

    await change(orderId, taskId, 'CUSTOMER', 'NEW');

    expect(await prices(taskId)).toEqual({ PART: '95.00', LABOR: '100.00' });
  });

  it('order, estimate and invoice draft show the same labor rate', async () => {
    const orderId = await newOrder();
    const taskId = await newTask(orderId, [labor()]);
    await change(orderId, taskId, 'WARRANTY', 'NEW');
    await change(orderId, taskId, 'CUSTOMER', 'NEW');

    const estimate = await asAdmin(
      api().post(`/api/workshop/orders/${orderId}/estimates`),
    ).expect(201);

    // 2 h at 100 plus 20 % VAT.
    expect(estimate.body.live_total_gross).toBe('240.00');
    expect(await prices(taskId)).toEqual({ LABOR: '100.00' });
    // An open draft estimate would block finishing the task.
    await prisma.workshopEstimateVersion.updateMany({
      where: { estimate: { workshop_order_id: orderId } },
      data: { status: 'APPROVED' },
    });
    expect(await invoicePrices(orderId, taskId)).toEqual(['100.00']);
  });

  it.each([
    ['CUSTOMER', '100.00'],
    ['WARRANTY', '70.00'],
    ['GOODWILL', '60.00'],
  ])('bills %s at the labor rate the order shows', async (bearer, rate) => {
    const orderId = await newOrder();
    const taskId = await newTask(orderId, [labor()]);
    if (bearer !== 'CUSTOMER') {
      await change(orderId, taskId, bearer, 'NEW');
    }

    expect(await prices(taskId)).toEqual({ LABOR: rate });
    expect(await invoicePrices(orderId, taskId)).toEqual([rate]);
  });

  it('shows the warranty rate on a warranty line of a customer task', async () => {
    const orderId = await newOrder();
    const taskId = await newTask(orderId, [
      { ...labor(), costBearer: 'WARRANTY' },
    ]);

    expect(await prices(taskId)).toEqual({ LABOR: '70.00' });
    expect(await invoicePrices(orderId, taskId)).toEqual(['70.00']);
  });

  it('refuses a line save of the list from before a payer change or its undo', async () => {
    const orderId = await newOrder();
    const taskId = await newTask(orderId, [part(), labor()]);
    const version = async () =>
      (await prisma.workshopTask.findFirstOrThrow({ where: { id: taskId } }))
        .line_items_version;
    const saveWith = (expectedLineItemsVersion: number) =>
      asAdmin(
        api().patch(
          `/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`,
        ),
      ).send({ expectedLineItemsVersion, items: [part(), labor()] });

    const beforeChange = await version();
    const { changeId } = await change(orderId, taskId, 'WARRANTY', 'NEW');
    await saveWith(beforeChange).expect(409);
    const beforeUndo = await version();
    await undo(orderId, taskId, changeId).expect(200);
    await saveWith(beforeUndo).expect(409);
  });

  it('leaves a labor rate typed on a new line unless it is ticked', async () => {
    const orderId = await newOrder();
    const taskId = await newTask(orderId, [labor(55)]);

    const { shown } = await change(orderId, taskId, 'WARRANTY', 'NEW');

    expect(shown.lines).toMatchObject([{ manual: true }]);
    expect(await prices(taskId)).toEqual({ LABOR: '55.00' });
  });

  it('goes back to the former customer price when the customer has no price group', async () => {
    const customerId = (await seedInvoiceReadyCustomer(basePrisma, tenantId))
      .id;
    const orderId = await newOrder(customerId);
    const taskId = await newTask(orderId, [labor()]);
    await change(orderId, taskId, 'WARRANTY', 'NEW', true);
    expect(await prices(taskId)).toEqual({ LABOR: '70.00' });

    await change(orderId, taskId, 'CUSTOMER', 'NEW');

    expect(await prices(taskId)).toEqual({ LABOR: '100.00' });
  });

  /** A task whose lines are asked of the manufacturer, answered and applied. */
  async function answered(input: {
    type: string;
    answer: Record<string, unknown>;
    items?: Array<Record<string, unknown>>;
    bearer?: string;
    customerId?: string;
    prepare?: (orderId: string) => Promise<unknown>;
  }) {
    const orderId = await newOrder(input.customerId);
    await input.prepare?.(orderId);
    const taskId = await newTask(
      orderId,
      input.items ?? [part(), labor()],
      input.bearer,
    );
    const requestId = await askAndApply(orderId, taskId, input);
    return { orderId, taskId, requestId };
  }

  async function askAndApply(
    orderId: string,
    taskId: string,
    input: {
      type: string;
      answer: Record<string, unknown>;
      previousRequestId?: string;
    },
  ) {
    const base = `/api/workshop/orders/${orderId}/warranty-approvals`;
    const asked = await asAdmin(api().post(base))
      .send({
        type: input.type,
        reason: 'Noise',
        lineItemIds: (await lines(taskId)).map((line) => line.id),
        previousRequestId: input.previousRequestId,
      })
      .expect(201);
    await asAdmin(api().put(`${base}/${asked.body.id}/answer`))
      .send(input.answer)
      .expect(200);
    await asAdmin(api().post(`${base}/${asked.body.id}/apply`))
      .send({ restPayer: 'CUSTOMER' })
      .expect(201);
    return asked.body.id as string;
  }

  const approval = (status: string, sharePct: number) => ({
    status,
    approvalNumber: '4749',
    validUntil: new Date(Date.now() + 30 * 86_400_000)
      .toISOString()
      .slice(0, 10),
    laborSharePct: sharePct,
    partsSharePct: sharePct,
  });

  it('bills a refused request at the customer prices again', async () => {
    const { orderId, taskId } = await answered({
      type: 'GEWAEHRLEISTUNG',
      answer: { status: 'REFUSED' },
      bearer: 'WARRANTY',
    });

    expect(await prices(taskId)).toEqual({ PART: '100.00', LABOR: '100.00' });
    expect(await invoicePrices(orderId, taskId)).toEqual(['100.00', '100.00']);
  });

  it('bills an approved follow-up of a refused request at the manufacturer prices', async () => {
    const { orderId, taskId, requestId } = await answered({
      type: 'GEWAEHRLEISTUNG',
      answer: { status: 'REFUSED' },
      bearer: 'WARRANTY',
    });

    await askAndApply(orderId, taskId, {
      type: 'GEWAEHRLEISTUNG',
      answer: approval('APPROVED', 100),
      previousRequestId: requestId,
    });

    expect(await prices(taskId)).toEqual({ PART: '92.00', LABOR: '70.00' });
    expect(await invoicePrices(orderId, taskId)).toEqual(['70.00', '92.00']);
  });

  it('never bills the manufacturer more than the approved maximum', async () => {
    const { orderId, taskId } = await answered({
      type: 'KULANZ',
      answer: { ...approval('APPROVED', 100), maxAmountNet: 80 },
      items: [part()],
      bearer: 'WARRANTY',
    });

    // The part cost the warranty 92; shared, it is billed from the shop price of 100.
    expect(await prices(taskId)).toEqual({ PART: '100.00' });
    expect(await invoicePrices(orderId, taskId)).toEqual(['20.00', '80.00']);
  });

  it('bills nothing to the customer when a discounted part fits the approved maximum', async () => {
    const group = await prisma.partsPriceGroup.create({
      data: { tenant_id: tenantId, code: 'TEN', name: 'Ten percent off' },
    });
    await prisma.partsPriceRule.create({
      data: {
        tenant_id: tenantId,
        group_id: group.id,
        sequence: 1,
        name: 'Ten percent off',
        basis: 'SALES_PRICE',
        discount_percent: 10,
      },
    });
    const customerId = (await seedInvoiceReadyCustomer(basePrisma, tenantId))
      .id;
    await prisma.customer.update({
      where: { id: customerId },
      data: { parts_price_group_id: group.id },
    });

    // 100 less 10 %: the customer's 90 is the approved maximum, the goodwill price of 100 is above it.
    const { orderId, taskId } = await answered({
      type: 'KULANZ',
      answer: { ...approval('APPROVED', 100), maxAmountNet: 90 },
      items: [part()],
      customerId,
    });

    expect(await invoicePrices(orderId, taskId)).toEqual(['90.00']);
    expect(
      await prisma.invoice.count({
        where: { workshop_order_id: orderId, cost_bearer: 'CUSTOMER' },
      }),
    ).toBe(0);
  });

  it('goes back to the typed rate when the goodwill rate exceeds the approved maximum', async () => {
    const goodwillRate = (hourly_rate: number) =>
      prisma.laborPriceGroup.updateMany({
        where: { tenant_id: tenantId, code: 'GOOD' },
        data: { hourly_rate },
      });
    await goodwillRate(120);
    try {
      // 2 h typed at 80 instead of the customer group's 100.
      const { orderId, taskId } = await answered({
        type: 'KULANZ',
        answer: { ...approval('APPROVED', 100), maxAmountNet: 160 },
        items: [{ ...labor(80), qty: 2 }],
      });

      expect(await prices(taskId)).toEqual({ LABOR: '80.00' });
      expect(await invoicePrices(orderId, taskId)).toEqual(['80.00']);
      expect(
        await prisma.invoice.count({
          where: { workshop_order_id: orderId, cost_bearer: 'CUSTOMER' },
        }),
      ).toBe(0);
    } finally {
      await goodwillRate(60);
    }
  });

  it('splits a goodwill share at the shop prices and the goodwill rate', async () => {
    const { orderId, taskId } = await answered({
      type: 'KULANZ',
      answer: approval('APPROVED_IN_PART', 50),
      bearer: 'WARRANTY',
    });

    expect(await prices(taskId)).toEqual({ PART: '100.00', LABOR: '100.00' });
    // Half each: part 50 and 50; 2 h labor at 100 for the customer and at 60 for goodwill.
    expect(await invoicePrices(orderId, taskId)).toEqual([
      '30.00',
      '50.00',
      '50.00',
      '50.00',
    ]);
  });

  it('bills a refused typed rate again without a labor price group', async () => {
    const customerId = (await seedInvoiceReadyCustomer(basePrisma, tenantId))
      .id;
    const { orderId, taskId } = await answered({
      type: 'GEWAEHRLEISTUNG',
      answer: { status: 'REFUSED' },
      items: [labor()],
      bearer: 'WARRANTY',
      customerId,
    });

    expect(await prices(taskId)).toEqual({ LABOR: '100.00' });
    expect(await invoicePrices(orderId, taskId)).toEqual(['100.00']);
  });

  it('prices approved work at the manufacturer rate despite a running insurer warranty', async () => {
    const insurer = (await seedInvoiceReadyCustomer(basePrisma, tenantId)).id;
    const group = await prisma.laborPriceGroup.create({
      data: {
        tenant_id: tenantId,
        code: 'INSURER',
        name: 'Insurer',
        hourly_rate: 150,
      },
    });
    await prisma.customer.update({
      where: { id: insurer },
      data: { labor_price_group_id: group.id },
    });
    const { orderId, taskId } = await answered({
      type: 'GEWAEHRLEISTUNG',
      answer: approval('APPROVED', 100),
      items: [labor()],
      prepare: async (orderId) => {
        const order = await prisma.workshopOrder.findFirstOrThrow({
          where: { id: orderId },
        });
        await prisma.vehicleParty.create({
          data: {
            tenant_id: tenantId,
            vehicle_id: order.vehicle_id,
            customer_id: insurer,
            role: 'WARRANTY_PROVIDER',
          },
        });
      },
    });

    expect(await prices(taskId)).toEqual({ LABOR: '70.00' });
    expect(await invoicePrices(orderId, taskId)).toEqual(['70.00']);
  });

  it('refuses to undo a payer change once the new payer is invoiced', async () => {
    const orderId = await newOrder();
    const paid = await newTask(orderId, [labor()], 'WARRANTY');
    const open = await newTask(orderId, [labor()]);
    const payerCustomerId = (
      await seedInvoiceReadyCustomer(basePrisma, tenantId)
    ).id;
    const shown = await preview(orderId, paid, { payerCustomerId }).expect(200);
    const changeId = randomUUID();
    await patchTask(orderId, paid, {
      payerCustomerId,
      priceDecision: { choice: 'KEEP', state: shown.body.state, changeId },
    }).expect(200);
    await patchTask(orderId, paid, { status: 'DONE' }).expect(200);
    await patchTask(orderId, open, { status: 'DONE' }).expect(200);
    await asAdmin(api().post('/api/invoices/drafts'))
      .send({ workshopOrderId: orderId })
      .expect(201);
    const draft = await prisma.invoice.findFirstOrThrow({
      where: { workshop_order_id: orderId, cost_bearer: 'WARRANTY' },
    });
    await asAdmin(api().patch(`/api/invoices/${draft.id}/issue`)).expect(200);

    const res = await undo(orderId, paid, changeId).expect(409);

    expect(res.body.code).toBe('WORKSHOP_TASK_PAYER_INVOICED');
  });

  it.each([
    // Goodwill: sales price for the part, the goodwill payer's rate for labor.
    ['GOODWILL', { PART: '100.00', LABOR: '60.00' }],
    // Internal: sales price for the part; there is no internal payer, so labor keeps its rate.
    ['INTERNAL', { PART: '100.00', LABOR: '70.00' }],
  ])(
    'proposes the prices of %s and the customer prices on the way back',
    async (bearer, expected) => {
      const orderId = await newOrder();
      const taskId = await newTask(orderId, [part(), labor()]);
      await change(orderId, taskId, 'WARRANTY', 'NEW');

      await change(orderId, taskId, bearer, 'NEW');
      expect(await prices(taskId)).toEqual(expected);
      await change(orderId, taskId, 'CUSTOMER', 'NEW');

      expect(await prices(taskId)).toEqual({ PART: '100.00', LABOR: '100.00' });
    },
  );

  it('leaves a price entered by hand unless it is ticked', async () => {
    const orderId = await newOrder();
    const hand = part({ unitPrice: 55, priceSource: 'MANUAL' });
    const first = await newTask(orderId, [hand, labor()]);
    const second = await newTask(orderId, [hand]);

    const { shown } = await change(orderId, first, 'WARRANTY', 'NEW');
    expect(
      shown.lines.filter((line: { manual: boolean }) => line.manual),
    ).toHaveLength(1);
    expect((await prices(first)).PART).toBe('55.00');

    await change(orderId, second, 'WARRANTY', 'NEW', true);
    expect((await prices(second)).PART).toBe('92.00');
  });

  it('proposes nothing when no price changes', async () => {
    const orderId = await newOrder();
    const taskId = await newTask(orderId, [
      {
        type: 'LABOR',
        itemNo: 'FIX',
        description: 'Fixed',
        qty: 1,
        unitPrice: 50,
      },
    ]);
    await prisma.workshopTaskLineItem.updateMany({
      where: { workshop_task_id: taskId },
      data: { is_fixed_price: true },
    });

    const res = await preview(orderId, taskId, {
      costBearer: 'WARRANTY',
    }).expect(200);

    expect(res.body.lines).toEqual([]);
  });

  it('gives a new labor line of a warranty task the rate of the payer', async () => {
    const orderId = await newOrder();
    const taskId = await newTask(orderId, [labor()], 'WARRANTY');

    expect(await prices(taskId)).toEqual({ LABOR: '70.00' });
  });

  it('Rückgängig restores payer, prices, discounts and price source exactly', async () => {
    const orderId = await newOrder();
    const taskId = await newTask(orderId, [part(), labor()]);
    await prisma.workshopTaskLineItem.updateMany({
      where: { workshop_task_id: taskId, type: 'PART' },
      data: { line_discount_type: 'PERCENTAGE', line_discount_value: 10 },
    });
    const partDiscount = async () =>
      (await lines(taskId)).find((line) => line.type === 'PART')!
        .line_discount_value;
    const before = await lines(taskId);
    expect(await partDiscount()).toBe('10.00');

    const { changeId } = await change(orderId, taskId, 'WARRANTY', 'NEW');
    expect(await partDiscount()).toBeNull();
    await undo(orderId, taskId, changeId).expect(200);

    expect(await lines(taskId)).toEqual(before);
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { id: taskId },
    });
    expect([task.cost_bearer, task.payer_customer_id]).toEqual([
      'CUSTOMER',
      null,
    ]);
  });

  it('changes nothing when the task was changed meanwhile', async () => {
    const orderId = await newOrder();
    const taskId = await newTask(orderId, [part(), labor()]);
    const shown = await preview(orderId, taskId, {
      costBearer: 'WARRANTY',
    }).expect(200);
    await prisma.workshopTaskLineItem.updateMany({
      where: { workshop_task_id: taskId, type: 'LABOR' },
      data: { unit_price: 111 },
    });

    const res = await patchTask(orderId, taskId, {
      costBearer: 'WARRANTY',
      priceDecision: {
        choice: 'NEW',
        state: shown.body.state,
        changeId: randomUUID(),
      },
    }).expect(409);

    expect(res.body.code).toBe('WORKSHOP_PAYER_CHANGE_STALE');
    expect(await prices(taskId)).toEqual({ PART: '100.00', LABOR: '111.00' });
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { id: taskId },
    });
    expect(task.cost_bearer).toBe('CUSTOMER');
  });

  it('refuses to undo a change that was edited since', async () => {
    const orderId = await newOrder();
    const taskId = await newTask(orderId, [part()]);
    const { changeId } = await change(orderId, taskId, 'WARRANTY', 'NEW');
    await prisma.workshopTaskLineItem.updateMany({
      where: { workshop_task_id: taskId },
      data: { unit_price: 42 },
    });

    const res = await undo(orderId, taskId, changeId).expect(409);

    expect(res.body.code).toBe('WORKSHOP_PAYER_CHANGE_STALE');
    expect(await prices(taskId)).toEqual({ PART: '42.00' });
  });

  it('refuses the change when a line is on an issued invoice', async () => {
    const orderId = await newOrder();
    const billed = await newTask(orderId, [labor()]);
    const open = await newTask(orderId, [labor()], 'WARRANTY');
    await patchTask(orderId, billed, { status: 'DONE' }).expect(200);
    await patchTask(orderId, open, { status: 'DONE' }).expect(200);
    await asAdmin(api().post('/api/invoices/drafts'))
      .send({ workshopOrderId: orderId })
      .expect(201);
    const draft = await prisma.invoice.findFirstOrThrow({
      where: { workshop_order_id: orderId, cost_bearer: 'CUSTOMER' },
    });
    await asAdmin(api().patch(`/api/invoices/${draft.id}/issue`)).expect(200);

    const res = await patchTask(orderId, billed, { costBearer: 'WARRANTY' });

    expect(res.status).toBe(409);
    expect(await prices(billed)).toEqual({ LABOR: '100.00' });
  });

  it('writes payer and price change into the order history', async () => {
    const orderId = await newOrder();
    const taskId = await newTask(orderId, [part()]);

    await change(orderId, taskId, 'WARRANTY', 'NEW');

    const entry = await prisma.auditLog.findFirstOrThrow({
      where: { entity_id: orderId, source: 'workshop-payer-change' },
    });
    expect(entry.before).toMatchObject({
      moved_to_cost_bearer: 'CUSTOMER',
      line_prices: 'PAD-4749: 100.00',
    });
    expect(entry.after).toMatchObject({
      moved_to_cost_bearer: 'WARRANTY',
      line_prices: 'PAD-4749: 92.00',
    });
  });

  it('closes preview and undo to mechanics and to other tenants', async () => {
    const orderId = await newOrder();
    const taskId = await newTask(orderId, [part()]);
    const auth = app.get(AuthService);
    const tech = await createMemberBearer(
      basePrisma,
      auth,
      {
        tenantId,
        firebaseUid: 'unused',
        email: 'unused@example.com',
        role: 'ADMIN',
      },
      'TECH',
    );
    const other = await createTestTenant(basePrisma, 'aut-4749-other');
    const stranger = createTestAuthToken(auth, other);
    const url = `/api/workshop/orders/${orderId}/tasks/${taskId}/price-change`;
    try {
      for (const path of ['preview', 'undo']) {
        await api()
          .post(`${url}/${path}`)
          .set('Authorization', tech)
          .send({ changeId: randomUUID() })
          .expect(403);
        await api()
          .post(`${url}/${path}`)
          .set('Authorization', `Bearer ${stranger}`)
          .send(path === 'undo' ? { changeId: randomUUID() } : {})
          .expect(404);
      }
    } finally {
      await cleanupTestTenantGraph(basePrisma, other.tenantId);
    }
  });
});
