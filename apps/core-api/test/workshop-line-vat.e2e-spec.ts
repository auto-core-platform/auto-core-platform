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
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const REASON = 'Nicht steuerbarer Innenumsatz (Organschaft)';

describe('VAT rate per workshop order line (AUT-4368, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let token: string;
  let customerId: string;
  let partId: string;
  const writerFlag = process.env.INVOICE_BRANDING_WRITER_ENABLED;

  const api = () => request(app.getHttpServer());
  const asAdmin = (req: request.Test) =>
    req.set('Authorization', `Bearer ${token}`);

  /** An order with one task and no lines yet. */
  async function orderWithTask() {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        vin: `WVW${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        customer_id: customerId,
      },
    });
    const order = await asAdmin(api().post('/api/workshop/orders'))
      .send({
        customerId,
        vehicleId: vehicle.id,
        odometer: 1000,
        fuelLevel: 50,
      })
      .expect(201);
    const orderId = order.body.id as string;
    const task = await asAdmin(
      api().post(`/api/workshop/orders/${orderId}/tasks`),
    )
      .send({ title: 'Service' })
      .expect(201);
    return { orderId, taskId: task.body.id as string };
  }

  const patchLines = (
    orderId: string,
    taskId: string,
    expectedLineItemsVersion: number,
    items: unknown[],
  ) =>
    asAdmin(
      api().patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`),
    ).send({ expectedLineItemsVersion, items });

  const storedLines = (taskId: string) =>
    prisma.workshopTaskLineItem.findMany({
      where: { workshop_task_id: taskId },
      orderBy: { item_no: 'asc' },
    });

  /** No stock in this suite: the part counts as issued, so the task can be completed. */
  const completeTask = async (orderId: string, taskId: string) => {
    await prisma.workshopTaskLineItem.updateMany({
      where: { workshop_task_id: taskId, type: 'PART' },
      data: { part_execution_status: 'CONSUMED' },
    });
    await asAdmin(
      api().patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`),
    )
      .send({ status: 'DONE', estimateOverrideReason: 'Synthetic approval' })
      .expect(200);
  };

  const part = () => ({
    type: 'PART',
    itemNo: 'A-PART',
    description: 'Manual',
    qty: 1,
    unitPrice: 100,
    catalogItemId: partId,
  });
  const labor = (extra: Record<string, unknown> = {}) => ({
    type: 'LABOR',
    itemNo: 'B-LAB',
    description: 'Labor',
    qty: 1,
    unitPrice: 200,
    ...extra,
  });
  const fee = (extra: Record<string, unknown> = {}) => ({
    type: 'FEE',
    itemNo: 'C-FEE',
    description: 'Registration fee',
    qty: 1,
    unitPrice: 50,
    ...extra,
  });

  const saveFinanceSettings = (data: Record<string, unknown>) =>
    prisma.financeSettings.upsert({
      where: { tenant_id: tenantId },
      update: data,
      create: {
        tenant_id: tenantId,
        fiscal_year_start_month: 1,
        next_invoice_number: 5001,
        invoice_prefix: 'RE-VAT-',
        next_sales_order_number: 5001,
        sales_order_prefix: 'SO-VAT-',
        next_workshop_order_number: 1,
        workshop_order_prefix: 'WO-VAT-',
        ...data,
      },
    });

  /** Completed order: part at 10 % (revenue group), labor at 20 %, fee at 0 %. */
  async function mixedOrder(
    feeExtra: Record<string, unknown>,
    beforeDone: (orderId: string) => Promise<unknown> = async () => undefined,
  ) {
    const { orderId, taskId } = await orderWithTask();
    await patchLines(orderId, taskId, 0, [
      part(),
      labor(),
      fee({ taxRate: 0, ...feeExtra }),
    ]).expect(200);
    await beforeDone(orderId);
    await completeTask(orderId, taskId);
    return { orderId, taskId };
  }

  const createDraft = (orderId: string) =>
    asAdmin(api().post('/api/invoices/drafts')).send({
      workshopOrderId: orderId,
    });

  beforeAll(async () => {
    process.env.INVOICE_BRANDING_WRITER_ENABLED = 'true';
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    const tenant = await createTestTenant(basePrisma, 'aut-4368');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    token = createTestAuthToken(auth, tenant);
    const { profile } = await seedReadySellerAndAccountingProfile(
      basePrisma,
      tenantId,
    );
    customerId = (await seedInvoiceReadyCustomer(basePrisma, tenantId)).id;
    const group = await prisma.revenueGroup.create({
      data: {
        tenant_id: tenantId,
        name: 'Books 10',
        tax_rate: 10,
        account_number: '4010',
      },
    });
    partId = (
      await prisma.catalogItem.create({
        data: {
          tenant_id: tenantId,
          sku: `VAT-${randomUUID().slice(0, 8)}`,
          name: 'Manual',
          retail_price: 100,
          revenue_group_id: group.id,
        },
      })
    ).id;
    const rules = profile.mapping_rules as Array<Record<string, unknown>>;
    const rule = (
      sourceCategoryKey: string,
      sourceCategoryLabel: string,
      taxRate: string,
    ) => ({
      sourceCategoryKey,
      sourceCategoryLabel,
      taxMode: 'STANDARD',
      taxRate,
      revenueAccount: '8400',
      taxTreatment: 'automatic',
    });
    await prisma.legalEntityAccountingProfile.update({
      where: { id: profile.id },
      data: {
        mapping_rules: [
          ...rules,
          rule(`revenue_group:${group.id}`, 'Books 10', '10.00'),
          rule('manual_line', 'Manual invoice lines', '0.00'),
        ] as never,
      },
    });
  });

  afterAll(async () => {
    if (basePrisma && tenantId)
      await cleanupTestTenantGraph(basePrisma, tenantId);
    if (app) await teardownTestApp(app);
    if (writerFlag === undefined) {
      delete process.env.INVOICE_BRANDING_WRITER_ENABLED;
    } else {
      process.env.INVOICE_BRANDING_WRITER_ENABLED = writerFlag;
    }
  });

  it('prefills each line from the revenue group, else the country standard rate, and offers only country rates', async () => {
    const { orderId, taskId } = await orderWithTask();
    await patchLines(orderId, taskId, 0, [part(), labor()]).expect(200);

    expect((await storedLines(taskId)).map((l) => String(l.tax_rate))).toEqual([
      '10',
      '20',
    ]);
    const order = await asAdmin(
      api().get(`/api/workshop/orders/${orderId}`),
    ).expect(200);
    expect(order.body.allowedTaxRates).toEqual([20, 13, 10, 0]);
    const rates = (
      order.body.tasks[0].lineItems as Array<{
        itemNo: string;
        taxRate: number;
      }>
    ).map((l) => [l.itemNo, l.taxRate]);
    expect(rates).toEqual(
      expect.arrayContaining([
        ['A-PART', 10],
        ['B-LAB', 20],
      ]),
    );
  });

  it('prefills labor and fee lines from their default revenue groups', async () => {
    const defaults = [
      { item: labor(), column: 'default_revenue_group_labor_id', rate: 13 },
      { item: fee(), column: 'default_revenue_group_fee_id', rate: 10 },
    ];
    const settings: Record<string, number> = {};
    for (const { column, rate } of defaults) {
      const group = await prisma.revenueGroup.create({
        data: {
          tenant_id: tenantId,
          name: `Default ${column}`,
          tax_rate: rate,
          account_number: `41${rate}`,
        },
      });
      settings[column] = group.id;
    }
    await saveFinanceSettings(settings);
    try {
      const { taskId, orderId } = await orderWithTask();
      await patchLines(
        orderId,
        taskId,
        0,
        defaults.map((entry) => entry.item),
      ).expect(200);

      expect(
        (await storedLines(taskId)).map((l) => Number(l.tax_rate)),
      ).toEqual(defaults.map((entry) => entry.rate));
    } finally {
      await saveFinanceSettings({
        default_revenue_group_labor_id: null,
        default_revenue_group_fee_id: null,
      });
    }
  });

  it('keeps old 20 % lines of a German company editable until they are corrected', async () => {
    const { orderId, taskId } = await orderWithTask();
    await patchLines(orderId, taskId, 0, [labor(), fee()]).expect(200);
    // As the migration leaves lines of orders already billed at 20 %.
    await prisma.workshopTaskLineItem.updateMany({
      where: { workshop_task_id: taskId },
      data: { tax_rate: 20 },
    });
    const entity = await prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    await prisma.legalEntity.update({
      where: { id: entity.id },
      data: { country_iso: 'DE' },
    });
    try {
      const [first, second] = await storedLines(taskId);
      const lines = (laborRate: number, feeRate: number, qty = 2) => [
        labor({ id: first.id, qty, taxRate: laborRate }),
        fee({ id: second.id, taxRate: feeRate }),
      ];
      await patchLines(orderId, taskId, 1, lines(20, 20)).expect(200);
      await patchLines(orderId, taskId, 2, lines(19, 20)).expect(200);
      await patchLines(orderId, taskId, 3, lines(19, 19)).expect(200);
      // Once corrected, 20 % is a changed rate and refused.
      await patchLines(orderId, taskId, 4, lines(20, 19)).expect(400);
      expect(
        (await storedLines(taskId)).map((l) => Number(l.tax_rate)),
      ).toEqual([19, 19]);
    } finally {
      await prisma.legalEntity.update({
        where: { id: entity.id },
        data: { country_iso: entity.country_iso },
      });
    }
  });

  it('refuses a rate the country does not have and keeps the line unchanged', async () => {
    const { orderId, taskId } = await orderWithTask();
    await patchLines(orderId, taskId, 0, [labor()]).expect(200);
    const [line] = await storedLines(taskId);

    const res = await patchLines(orderId, taskId, 1, [
      labor({ id: line.id, taxRate: 19 }),
    ]).expect(400);

    expect(res.body.code).toBe('INVOICE_ITEM_TAX_RATE_NOT_ALLOWED');
    expect(String((await storedLines(taskId))[0].tax_rate)).toBe('20');
  });

  it('prices a gross line at its own rate', async () => {
    const { orderId, taskId } = await orderWithTask();
    await patchLines(orderId, taskId, 0, [
      labor({ taxRate: 10, grossUnitPrice: 110 }),
    ]).expect(200);
    expect(String((await storedLines(taskId))[0].unit_price)).toBe('100');
  });

  it('blocks the invoice for a 0 % line without a reason', async () => {
    const { orderId } = await mixedOrder({});

    const res = await createDraft(orderId).expect(400);

    expect(res.body.code).toBe('WORKSHOP_ZERO_RATE_REASON_REQUIRED');
    expect(res.body.description).toBe('Registration fee');
  });

  it('estimate, invoice and credit note use the rate of each line', async () => {
    let estimateId = '';
    const { orderId } = await mixedOrder({ taxReason: REASON }, async (id) => {
      const estimate = await asAdmin(
        api().post(`/api/workshop/orders/${id}/estimates`),
      )
        .send({})
        .expect(201);
      estimateId = estimate.body.versions[0].id as string;
    });
    const version = await asAdmin(
      api().get(`/api/workshop/estimates/${estimateId}`),
    ).expect(200);

    const draft = await createDraft(orderId).expect(201);
    await asAdmin(api().patch(`/api/invoices/${draft.body.id}/issue`)).expect(
      200,
    );
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id: draft.body.id },
      include: { items: { orderBy: { position: 'asc' } } },
    });

    // 100 at 10 % + 200 at 20 % + 50 at 0 %
    expect(String(invoice.total_net)).toBe('350');
    expect(String(invoice.total_tax)).toBe('50');
    expect(String(invoice.total_gross)).toBe('400');
    expect(version.body.draft_preview.totals).toMatchObject({
      total_net: '350.00',
      total_tax: '50.00',
      total_gross: '400.00',
    });
    expect(
      (
        version.body.draft_preview.totals.tax_breakdown as Array<{
          rate: string;
        }>
      ).map((b) => b.rate),
    ).toEqual(expect.arrayContaining(['0.00', '10.00', '20.00']));
    const snapshot = invoice.snapshot as {
      tax_breakdown: Array<{ rate: string }>;
      items: Array<{
        tax_reason?: string;
        accounting_allocation: { taxRate: string };
      }>;
    };
    expect(snapshot.tax_breakdown.map((b) => b.rate).sort()).toEqual([
      '0.00',
      '10.00',
      '20.00',
    ]);
    // The accounting export books from these allocations.
    expect(
      snapshot.items.map((i) => i.accounting_allocation.taxRate).sort(),
    ).toEqual(['0.00', '10.00', '20.00']);
    expect(snapshot.items.map((i) => i.tax_reason).filter(Boolean)).toEqual([
      REASON,
    ]);

    const credit = await asAdmin(
      api().post(`/api/invoices/${invoice.id}/credit-notes`),
    )
      .send({
        date: invoice.date.toISOString().slice(0, 10),
        reason: 'Full correction',
        mode: 'FULL',
      })
      .expect(201);
    // The correction takes the VAT of each line: the invoice's own totals.
    const stored = await asAdmin(
      api().get(`/api/credit-notes/${credit.body.id as string}`),
    ).expect(200);
    expect(stored.body).toMatchObject({
      totalNet: '350.00',
      totalTax: '50.00',
      totalGross: '400.00',
    });
    expect(
      (stored.body.items as Array<{ snapshot: { tax_rate: string } }>)
        .map((i) => i.snapshot.tax_rate)
        .sort(),
    ).toEqual(['0.00', '10.00', '20.00']);
  });

  it('split invoicing keeps the rate of each line on both invoices', async () => {
    await saveFinanceSettings({ split_invoicing_enabled: true });
    await asAdmin(api().put('/api/finance/cost-bearer-payers'))
      .send({ cost_bearer: 'WARRANTY', payer_customer_id: customerId })
      .expect(200);
    const { orderId, taskId } = await orderWithTask();
    await patchLines(orderId, taskId, 0, [
      part(),
      labor({ costBearer: 'WARRANTY' }),
    ]).expect(200);
    await completeTask(orderId, taskId);

    await createDraft(orderId).expect(201);

    const invoices = await prisma.invoice.findMany({
      where: { workshop_order_id: orderId },
      include: { items: true },
      orderBy: { cost_bearer: 'asc' },
    });
    expect(
      invoices.map((i) => [
        i.cost_bearer,
        i.items.map((item) => String(item.tax_rate)),
        String(i.total_gross),
      ]),
    ).toEqual([
      ['CUSTOMER', ['10'], '110'],
      ['WARRANTY', ['20'], '240'],
    ]);
  });

  it('a German company starts at 19 % and ignores a rate Germany does not have', async () => {
    const { taskId } = await orderWithTask();
    const entity = await prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    const rate = async (type: string, catalogItemId: string | null) => {
      const rows = await basePrisma.$queryRaw<Array<{ rate: unknown }>>`
        SELECT workshop_line_default_tax_rate(${tenantId}, ${taskId}, ${type}, ${catalogItemId}) AS rate`;
      return String(rows[0].rate);
    };
    await prisma.legalEntity.update({
      where: { id: entity.id },
      data: { country_iso: 'DE' },
    });
    try {
      expect(await rate('LABOR', null)).toBe('19');
      expect(await rate('PART', partId)).toBe('19');
    } finally {
      await prisma.legalEntity.update({
        where: { id: entity.id },
        data: { country_iso: entity.country_iso },
      });
    }
  });
});
