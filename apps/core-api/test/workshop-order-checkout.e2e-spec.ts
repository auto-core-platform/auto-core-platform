import { INestApplication } from '@nestjs/common';
import { CustomerBlockLevel, RksvMode } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createCompanyPayer,
  createOrderForNewVehicle,
} from './bill-to-test-utils.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { payCashTwice } from './helpers/settle-twice.js';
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
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-4738: the preview behind "Abrechnen und kassieren" on a workshop order. */
describe('Workshop order checkout (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let token: string;
  let customerId: string;

  const api = () => request(app.getHttpServer());
  const asAdmin = (req: request.Test) =>
    req.set('Authorization', `Bearer ${token}`);
  const post = (path: string, body: object = {}) =>
    asAdmin(api().post(`/api${path}`)).send(body);
  const preview = (orderId: string) =>
    asAdmin(api().get(`/api/invoices/workshop-orders/${orderId}/checkout`));

  async function setSplit(split_invoicing_enabled: boolean) {
    const prefixes = {
      invoice_prefix: 'RE-WCO-',
      sales_order_prefix: 'SO-WCO-',
      workshop_order_prefix: 'WO-WCO-',
    };
    const numbers = {
      next_invoice_number: 1001,
      next_sales_order_number: 1001,
      next_workshop_order_number: 1,
    };
    await prisma.financeSettings.upsert({
      where: { tenant_id: tenant.tenantId },
      update: { split_invoicing_enabled },
      create: {
        ...prefixes,
        ...numbers,
        tenant_id: tenant.tenantId,
        fiscal_year_start_month: 1,
        split_invoicing_enabled,
      },
    });
  }

  const patch = (path: string, body: object) =>
    asAdmin(api().patch(`/api${path}`))
      .send(body)
      .expect(200);

  const laborLine = (unitPrice: number) => ({
    type: 'LABOR',
    itemNo: 'LAB-1',
    description: 'Labor',
    qty: 1,
    unitPrice,
  });

  async function addDoneTask(
    orderId: string,
    unitPrice: number,
    costBearer?: 'WARRANTY',
  ) {
    const base = `/workshop/orders/${orderId}/tasks`;
    const { body } = await post(base, { title: 'Labor' }).expect(201);
    await patch(`${base}/${body.id}/line-items`, {
      expectedLineItemsVersion: 0,
      items: [laborLine(unitPrice)],
    });
    await patch(`${base}/${body.id}`, { status: 'DONE', costBearer });
    return body.id as string;
  }

  /** A completed order with one labor task per price; `bearer` says who pays it. */
  async function completedOrder(
    ...tasks: Array<[unitPrice: number, bearer?: 'WARRANTY']>
  ) {
    const order = await createOrderForNewVehicle({
      app,
      prisma,
      tenantId: tenant.tenantId,
      token,
      customerId,
    });
    const orderId = order.body.id as string;
    for (const [unitPrice, costBearer] of tasks) {
      await addDoneTask(orderId, unitPrice, costBearer);
    }
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { status: 'COMPLETED' },
    });
    return orderId;
  }

  async function setWarrantyPayer(name: 'Bau' | 'Leasing') {
    const payer = await createCompanyPayer(prisma, tenant.tenantId, name);
    await asAdmin(api().put('/api/finance/cost-bearer-payers'))
      .send({ cost_bearer: 'WARRANTY', payer_customer_id: payer.id })
      .expect(200);
  }

  type CreatedDraft = {
    id: string;
    cost_bearer: 'CUSTOMER' | 'WARRANTY';
    total_gross: string;
    discount_takeover?: unknown;
  };

  /** Creates the drafts of the order; only split invoicing lists them in `invoices`. */
  async function createDrafts(orderId: string): Promise<CreatedDraft[]> {
    const { body } = await post('/invoices/drafts', {
      workshopOrderId: orderId,
    }).expect(201);
    return body.invoices ?? [body];
  }

  async function creditInFull(invoiceId: string) {
    // The credit date follows the invoice's own day, not the clock.
    const { date_day } = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
      select: { date_day: true },
    });
    const note = await post(`/invoices/${invoiceId}/credit-notes`, {
      date: date_day.toISOString().slice(0, 10),
      reason: 'Wrong recipient',
      mode: 'FULL',
    }).expect(201);
    await post(`/credit-notes/${note.body.id}/finalize`, {
      expectedVersion: note.body.version,
      idempotencyKey: randomUUID(),
    }).expect(201);
  }

  /** Issues each payer's invoice with its percentage, credits all in full and returns what new drafts should name. */
  async function billAndCredit(
    orderId: string,
    percent: Partial<Record<CreatedDraft['cost_bearer'], number>>,
  ) {
    const takeovers: Partial<Record<CreatedDraft['cost_bearer'], object>> = {};
    const drafts = await createDrafts(orderId);
    for (const { id, cost_bearer } of drafts) {
      const value = percent[cost_bearer]!;
      await patch(`/invoices/${id}/discounts`, {
        globalDiscountType: 'PERCENTAGE',
        globalDiscountValue: value,
      });
      const issued = await patch(`/invoices/${id}/issue`, {});
      takeovers[cost_bearer] = {
        invoice_number: issued.body.invoice_number,
        type: 'PERCENTAGE',
        value: value.toFixed(2),
        taken_over: true,
      };
    }
    for (const { id } of drafts) await creditInFull(id);
    return takeovers;
  }

  const invoicesOf = (orderId: string) =>
    prisma.invoice.findMany({
      where: { tenant_id: tenant.tenantId, workshop_order_id: orderId },
    });

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut-4738');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    token = createTestAuthToken(app.get(AuthService), tenant);
    await seedReadySellerAndAccountingProfile(basePrisma, tenant.tenantId);
    await prisma.legalEntity.updateMany({
      where: { tenant_id: tenant.tenantId },
      data: { rksv_mode: RksvMode.REQUIRED_EXTERNAL_KASSE },
    });
    customerId = (await seedInvoiceReadyCustomer(basePrisma, tenant.tenantId))
      .id;
  });

  afterAll(async () => {
    if (basePrisma && tenant)
      await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    if (app) await teardownTestApp(app);
  });

  it('WHEN payment fails after issuing THEN the flow continues with the one invoice and one payment', async () => {
    await setSplit(false);
    const orderId = await completedOrder([100]);
    const before = await preview(orderId).expect(200);
    expect(before.body).toMatchObject({
      gross: '120.00',
      amountToPay: '120.00',
      paymentWay: 'EXTERNAL_KASSE',
      blockers: [],
      invoice: null,
      createsDrafts: true,
      openDrafts: [],
    });
    expect(await invoicesOf(orderId)).toHaveLength(0);

    const draft = await post('/invoices/drafts', {
      workshopOrderId: orderId,
    }).expect(201);
    await asAdmin(api().patch(`/api/invoices/${draft.body.id}/issue`)).expect(
      200,
    );

    const open = await preview(orderId).expect(200);
    expect(open.body).toMatchObject({
      amountToPay: '120.00',
      blockers: [],
      createsDrafts: false,
      invoice: { id: draft.body.id },
    });

    await payCashTwice(post, draft.body.id, '120.00');

    expect(await invoicesOf(orderId)).toHaveLength(1);
    expect(
      await prisma.payment.count({
        where: { tenant_id: tenant.tenantId, invoice_id: draft.body.id },
      }),
    ).toBe(1);
    const paid = await preview(orderId).expect(200);
    expect(paid.body).toMatchObject({ amountToPay: '0.00' });
  });

  it('WHEN there are two payers THEN only the customer share is to pay and the rest stays a draft', async () => {
    await setSplit(true);
    await setWarrantyPayer('Bau');

    const orderId = await completedOrder([100], [260, 'WARRANTY']);
    const before = await preview(orderId).expect(200);
    expect(before.body).toMatchObject({
      amountToPay: '120.00',
      blockers: [],
      createsDrafts: true,
      openDrafts: [{ costBearer: 'WARRANTY', gross: '312.00' }],
    });

    await post('/invoices/drafts', { workshopOrderId: orderId }).expect(201);
    const drafted = await preview(orderId).expect(200);
    expect(drafted.body).toMatchObject({
      amountToPay: '120.00',
      createsDrafts: false,
      openDrafts: [{ costBearer: 'WARRANTY', gross: '312.00' }],
    });

    const warrantyOnly = await completedOrder([50, 'WARRANTY']);
    const nothing = await preview(warrantyOnly).expect(200);
    expect(nothing.body).toMatchObject({
      amountToPay: '0.00',
      blockers: [],
      invoice: null,
      createsDrafts: true,
      openDrafts: [{ costBearer: 'WARRANTY', gross: '60.00' }],
    });
  });

  it('AUT-4829: WHEN a discounted invoice was credited in full THEN the preview shows what the new draft gets', async () => {
    await setSplit(false);
    const orderId = await completedOrder([100]);
    const { CUSTOMER: takeover } = await billAndCredit(orderId, {
      CUSTOMER: 10,
    });

    const before = await preview(orderId).expect(200);
    expect(before.body).toMatchObject({
      gross: '108.00',
      createsDrafts: true,
      discountTakeover: takeover,
    });

    const [draft] = await createDrafts(orderId);
    expect(Number(draft.total_gross).toFixed(2)).toBe(before.body.gross);
    expect(draft.discount_takeover).toEqual(takeover);
    const drafted = await preview(orderId).expect(200);
    expect(drafted.body.gross).toBe(before.body.gross);
    expect(drafted.body.discountTakeover).toBeUndefined();
  });

  it('AUT-4829: WHEN the invoices of two payers were credited in full THEN each new draft takes over its own discount', async () => {
    await setSplit(true);
    try {
      await setWarrantyPayer('Bau');
      const orderId = await completedOrder([100], [260, 'WARRANTY']);
      const takeovers = await billAndCredit(orderId, {
        CUSTOMER: 10,
        WARRANTY: 5,
      });

      const before = await preview(orderId).expect(200);
      expect(before.body).toMatchObject({
        gross: '108.00',
        createsDrafts: true,
        openDrafts: [{ costBearer: 'WARRANTY', gross: '296.40' }],
        discountTakeover: takeovers.CUSTOMER,
      });

      const drafts = await createDrafts(orderId);
      expect(drafts).toHaveLength(2);
      const byBearer = new Map(drafts.map((d) => [d.cost_bearer, d]));
      const customer = byBearer.get('CUSTOMER')!;
      const warranty = byBearer.get('WARRANTY')!;
      expect(Number(customer.total_gross).toFixed(2)).toBe(before.body.gross);
      expect(Number(warranty.total_gross).toFixed(2)).toBe(
        before.body.openDrafts[0].gross,
      );
      expect(customer.discount_takeover).toEqual(takeovers.CUSTOMER);
      expect(warranty.discount_takeover).toEqual(takeovers.WARRANTY);
    } finally {
      await setSplit(false);
    }
  });

  it('WHEN the payer is blocked or asks for an order number THEN the preview says so and writes nothing', async () => {
    await setSplit(false);
    const orderId = await completedOrder([100]);
    const block = (level: CustomerBlockLevel, orderNumber: boolean) =>
      prisma.customer.update({
        where: { id: customerId },
        data: { block_level: level, requires_order_number: orderNumber },
      });
    await block(CustomerBlockLevel.INVOICING, true);
    const res = await preview(orderId).expect(200);
    await block(CustomerBlockLevel.NONE, false);

    expect(res.body.blockers).toEqual([
      'CUSTOMER_BLOCKED',
      'ORDER_NUMBER_MISSING',
    ]);
    expect(await invoicesOf(orderId)).toHaveLength(0);

    await prisma.customer.update({
      where: { id: customerId },
      data: { address_street: null },
    });
    const incomplete = await preview(orderId).expect(200);
    await prisma.customer.update({
      where: { id: customerId },
      data: { address_street: 'Musterstraße 1' },
    });
    expect(incomplete.body.blockers).toEqual(['CUSTOMER_DATA_INCOMPLETE']);
  });

  it('WHEN lines changed after the draft THEN the preview says so before the confirmation', async () => {
    await setSplit(true);
    await setWarrantyPayer('Leasing');
    const draftFor = (orderId: string) =>
      post('/invoices/drafts', { workshopOrderId: orderId }).expect(201);

    const moved = await completedOrder([100], [60]);
    await draftFor(moved);
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { workshop_order_id: moved },
      orderBy: { createdAt: 'desc' },
    });
    await patch(`/workshop/orders/${moved}/tasks/${task.id}`, {
      costBearer: 'WARRANTY',
    });
    const stale = await preview(moved).expect(200);
    expect(stale.body).toMatchObject({
      blockers: ['DRAFT_STALE'],
      createsDrafts: false,
      openDrafts: [],
    });

    const added = await completedOrder([100]);
    await draftFor(added);
    await addDoneTask(added, 60, 'WARRANTY');
    await prisma.workshopOrder.update({
      where: { id: added },
      data: { status: 'COMPLETED' },
    });
    const missing = await preview(added).expect(200);
    expect(missing.body).toMatchObject({
      blockers: ['DRAFT_BEARER_MISSING'],
      openDrafts: [],
    });
  });

  it('WHEN the order is stock preparation THEN the preview is a coded 409', async () => {
    await setSplit(false);
    const orderId = await completedOrder([100]);
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { purpose: 'STOCK_PREP', customer_id: null },
    });
    const res = await preview(orderId).expect(409);
    expect(res.body.code).toBe('WORKSHOP_CHECKOUT_NO_CUSTOMER');
  });

  it('WHEN a role may not invoice THEN the preview is refused with 403', async () => {
    const accounting = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'ACCOUNTING',
    );
    await api()
      .get(`/api/invoices/workshop-orders/${randomUUID()}/checkout`)
      .set('Authorization', accounting)
      .expect(403);
  });

  it('WHEN the order does not exist THEN the preview is 404', async () => {
    await preview(randomUUID()).expect(404);
  });
});
