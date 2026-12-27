import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TransactionType } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { AtpService } from '../src/inventory/atp.service.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SalesPickService } from '../src/sales/sales-order/sales-pick.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  createPickBin,
  createStockedPart,
  salesPickFixtures,
} from './helpers/sales-pick-fixtures.js';
import {
  activateTestSite,
  runInTestSession,
  teardownTestSuite,
} from './helpers/role-session.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';

describe('Sales invoice consumes picks per catalog item (AUT-1204, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: LedgerService;
  let picks: SalesPickService;
  let atp: AtpService;
  let tenant: TestTenantResult;
  let token: string;
  let siteId: string;
  let binR12: string;
  let itemId = '';
  let customerId: string;

  const tenantPrisma = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const inSession = <T>(fn: () => T) => runInTestSession(tenant, siteId, fn);
  const http = (method: 'post' | 'patch' | 'put' | 'get', path: string) =>
    request(app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', `Bearer ${token}`);

  const {
    stockAt,
    komId,
    createOrder: createPickOrder,
  } = salesPickFixtures({
    tenantPrisma,
    siteId: () => siteId,
    itemId: () => itemId,
    customerId: () => customerId,
    post: (path) => http('post', path),
  });
  const createOrder = async (quantity: number) => {
    const created = await createPickOrder(quantity);
    return { orderId: created.orderId, itemId: created.itemIds[0] };
  };

  const pick = (orderId: string, orderItemId: string, quantity: number) =>
    inSession(() => picks.pick({ orderId, itemId: orderItemId, quantity }));

  /** Draft invoice of the order, optionally with a changed item quantity, finalized. */
  async function invoice(orderId: string, quantity?: number) {
    const draft = await http('post', `/sales-orders/${orderId}/create-invoice`)
      .send()
      .expect(201);
    if (quantity !== undefined) {
      await http('patch', `/sales/invoices/${draft.body.id}`)
        .send({
          customerId,
          items: [
            {
              catalogItemId: itemId,
              description: 'Pick part',
              quantity,
              unitPrice: 10,
              taxRate: 20,
            },
          ],
        })
        .expect(200);
    }
    // AUT-4437: a lowered quantity is only issued with the confirmation that the rest is dropped.
    const done = await http(
      'put',
      `/sales/invoices/${draft.body.id}/finalize`,
    ).send({ dropUnbilledQuantity: true });
    expect(done.status).toBe(200);
    return done.body as { invoice_number: string };
  }

  const saleIssues = async (invoiceNumber: string) =>
    (
      await tenantPrisma().inventoryTransaction.findMany({
        where: {
          item_id: itemId,
          type: TransactionType.SALE_ISSUE,
          reference_id: invoiceNumber,
        },
      })
    ).map((row) => ({
      location_id: row.location_id,
      quantity: Number(row.quantity),
    }));

  /** Anti-criteria: nothing stays reserved on KOM, ledger and reservations reconcile. */
  async function expectCleanKom(orderId: string) {
    const kom = await komId();
    expect((await stockAt(kom)).reserved).toBe(0);
    const order = await tenantPrisma().salesOrder.findFirstOrThrow({
      where: { id: orderId },
    });
    expect(order.status).toBe('INVOICED');
    const open = await tenantPrisma().salesOrderItemPick.findMany({
      where: { sales_order_item: { sales_order_id: orderId } },
    });
    expect(
      open.every(
        (row) =>
          Number(row.quantity) ===
          Number(row.released_quantity) + Number(row.consumed_quantity),
      ),
    ).toBe(true);
    await inSession(async () => {
      for (const location of [binR12, kom]) {
        expect(await ledger.verifyLedgerIntegrity(itemId, location)).toBe(true);
        const stock = await tenantPrisma().inventoryStock.findFirst({
          where: { catalog_item_id: itemId, location_id: location },
        });
        if (stock) await atp.reconcileStock(stock.id);
      }
    });
  }

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ledger = app.get(LedgerService);
    picks = app.get(SalesPickService);
    atp = app.get(AtpService);
    tenant = await createTestTenant(prisma, 'aut1204');
    token = createTestAuthToken(app.get(AuthService), tenant);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await activateTestSite(prisma, tenant, siteId);
    binR12 = await createPickBin(
      tenantPrisma(),
      tenant.tenantId,
      siteId,
      'R-12',
    );
    await seedReadySellerAndAccountingProfile(tenantPrisma(), tenant.tenantId);
    customerId = (
      await seedInvoiceReadyCustomer(tenantPrisma(), tenant.tenantId)
    ).id;
  });

  afterAll(async () => {
    await teardownTestSuite(app, prisma, tenant);
  });

  /** A fresh article per test with 5 units in R-12. */
  beforeEach(async () => {
    itemId = await createStockedPart({
      tenantPrisma: tenantPrisma(),
      tenantId: tenant.tenantId,
      ledger,
      inSession,
      binId: binR12,
      skuPrefix: 'AUT1204',
    });
  });

  it('issues 3 picked units from KOM and leaves nothing reserved (scenario 1)', async () => {
    const order = await createOrder(3);
    await pick(order.orderId, order.itemId, 3);

    const { invoice_number } = await invoice(order.orderId);

    expect(await saleIssues(invoice_number)).toEqual([
      { location_id: await komId(), quantity: -3 },
    ]);
    expect(await stockAt(await komId())).toEqual({ onHand: 0, reserved: 0 });
    expect(await stockAt(binR12)).toEqual({ onHand: 2, reserved: 0 });
    const rows = await tenantPrisma().salesOrderItemPick.findMany({
      where: { sales_order_item_id: order.itemId },
    });
    expect(rows.map((row) => Number(row.consumed_quantity))).toEqual([3]);
    await expectCleanKom(order.orderId);
  });

  it('issues 2 from KOM and returns 1 to the source bin when the draft was lowered (scenario 2)', async () => {
    const order = await createOrder(3);
    await pick(order.orderId, order.itemId, 3);

    const { invoice_number } = await invoice(order.orderId, 2);

    expect(await saleIssues(invoice_number)).toEqual([
      { location_id: await komId(), quantity: -2 },
    ]);
    expect(await stockAt(await komId())).toEqual({ onHand: 0, reserved: 0 });
    expect(await stockAt(binR12)).toEqual({ onHand: 3, reserved: 0 });
    const rows = await tenantPrisma().salesOrderItemPick.findMany({
      where: { sales_order_item_id: order.itemId },
    });
    expect(
      rows.map((row) => [
        Number(row.consumed_quantity),
        Number(row.released_quantity),
      ]),
    ).toEqual([[2, 1]]);
    await expectCleanKom(order.orderId);
  });

  it('issues 3 from KOM and 2 by allocation when the invoice exceeds the picks (scenario 3)', async () => {
    const order = await createOrder(3);
    await pick(order.orderId, order.itemId, 3);

    const { invoice_number } = await invoice(order.orderId, 5);

    const issues = await saleIssues(invoice_number);
    expect(issues).toHaveLength(2);
    expect(issues).toEqual(
      expect.arrayContaining([
        { location_id: await komId(), quantity: -3 },
        { location_id: binR12, quantity: -2 },
      ]),
    );
    expect(await stockAt(binR12)).toEqual({ onHand: 0, reserved: 0 });
    expect(await stockAt(await komId())).toEqual({ onHand: 0, reserved: 0 });
    await expectCleanKom(order.orderId);
  });

  it('invoices an order without picks as before (scenario 4)', async () => {
    const order = await createOrder(3);

    const { invoice_number } = await invoice(order.orderId);

    expect(await saleIssues(invoice_number)).toEqual([
      { location_id: binR12, quantity: -3 },
    ]);
    expect(await stockAt(binR12)).toEqual({ onHand: 2, reserved: 0 });
    await expectCleanKom(order.orderId);
  });

  it('takes a pick while the invoice is a draft and refuses it once issued (scenario 5, AUT-3372)', async () => {
    const order = await createOrder(3);
    await pick(order.orderId, order.itemId, 1);
    const draft = await http(
      'post',
      `/sales-orders/${order.orderId}/create-invoice`,
    )
      .send()
      .expect(201);

    await pick(order.orderId, order.itemId, 1);
    await http('put', `/sales/invoices/${draft.body.id}/finalize`)
      .send()
      .expect(200);

    await expect(pick(order.orderId, order.itemId, 1)).rejects.toMatchObject({
      response: { code: 'SALES_PICK_ORDER_CLOSED' },
    });
  });

  it('does not issue twice when a release runs with the invoice (scenario 5)', async () => {
    const order = await createOrder(3);
    await pick(order.orderId, order.itemId, 3);
    const draft = await http(
      'post',
      `/sales-orders/${order.orderId}/create-invoice`,
    )
      .send()
      .expect(201);

    await Promise.allSettled([
      http('put', `/sales/invoices/${draft.body.id}/finalize`).send(),
      http('post', `/sales-orders/${order.orderId}/release-picks`).send(),
    ]);

    const finalized = await tenantPrisma().invoice.findFirstOrThrow({
      where: { id: draft.body.id },
    });
    const issues = await saleIssues(finalized.invoice_number ?? '');
    expect(issues.reduce((sum, row) => sum + row.quantity, 0)).toBe(-3);
    expect(
      (await stockAt(binR12)).onHand + (await stockAt(await komId())).onHand,
    ).toBe(2);
    await expectCleanKom(order.orderId);
  });

  const createDraft = (orderId: string) =>
    http('post', `/sales-orders/${orderId}/create-invoice`).send().expect(201);

  /** AUT-3359: a refused invoice names the part and both quantities and books nothing. */
  async function expectStockRefusal(draftId: string, requested: string) {
    const refused = await http('put', `/sales/invoices/${draftId}/finalize`)
      .send()
      .expect(409);
    const { sku } = await tenantPrisma().catalogItem.findFirstOrThrow({
      where: { id: itemId },
    });
    expect(refused.body).toMatchObject({
      code: 'SALES_STOCK_INSUFFICIENT',
      itemNo: sku,
      requested,
      available: '5',
    });
    const draft = await tenantPrisma().invoice.findFirstOrThrow({
      where: { id: draftId },
    });
    expect(draft.status).toBe('DRAFT');
  }

  it('names part, summed need and availability when two lines of one part exceed stock (AUT-3359)', async () => {
    const order = await createPickOrder(6, 1);
    const draft = await createDraft(order.orderId);

    await expectStockRefusal(draft.body.id, '7');
    // AUT-3363: the draft invoice confirmed the order, which holds all 5.
    expect(await stockAt(binR12)).toEqual({ onHand: 5, reserved: 5 });
  });

  it('counts the picks of the order as available in the refusal (AUT-3359)', async () => {
    const order = await createOrder(3);
    await pick(order.orderId, order.itemId, 3);
    const draft = await createDraft(order.orderId);
    await http('patch', `/sales/invoices/${draft.body.id}`)
      .send({
        customerId,
        items: [
          {
            catalogItemId: itemId,
            description: 'Pick part',
            quantity: 8,
            unitPrice: 10,
            taxRate: 20,
          },
        ],
      })
      .expect(200);

    await expectStockRefusal(draft.body.id, '8');
    expect(await stockAt(binR12)).toEqual({ onHand: 2, reserved: 0 });
  });
});
