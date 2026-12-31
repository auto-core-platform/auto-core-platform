import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TransactionType } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { AtpService } from '../src/inventory/atp.service.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  callSoapOperation,
  linkScannerUser,
  mapScannerStorage,
  seedScannerIntegration,
  type SeededScanner,
} from './helpers/scanner-fixtures.js';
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

type Result = Record<string, any>;
type Scanner = SeededScanner & { userId: string };

const asList = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

describe('autoscan sales orders as PartSalesOrder (e2e, AUT-1205)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: LedgerService;
  let atp: AtpService;
  let tenant: TestTenantResult;
  let token: string;
  let siteId: string;
  let binR12: string;
  let itemId = '';
  let customerId: string;
  let clerk: Scanner;
  let mechanic: Scanner;
  let accountant: Scanner;
  let disabled: Scanner;

  const tp = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const inSession = <T>(fn: () => T) => runInTestSession(tenant, siteId, fn);
  const http = (method: 'post' | 'patch' | 'put' | 'get', path: string) =>
    request(app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', `Bearer ${token}`);
  const { stockAt, komId, createOrder } = salesPickFixtures({
    tenantPrisma: tp,
    siteId: () => siteId,
    itemId: () => itemId,
    customerId: () => customerId,
    post: (path) => http('post', path),
  });

  async function seed(
    modules: string[],
    role: 'ADMIN' | 'TECH' | 'ACCOUNTING',
  ): Promise<Scanner> {
    const scanner = await seedScannerIntegration(prisma, tenant, {
      modules,
      name: `AS-5e ${role}`,
    });
    await mapScannerStorage(prisma, tenant, scanner, {
      storageCode: 'PARTS',
      siteId,
    });
    const userId = await linkScannerUser(prisma, tenant, scanner, {
      role,
      siteId,
    });
    return { ...scanner, userId };
  }

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ledger = app.get(LedgerService);
    atp = app.get(AtpService);
    tenant = await createTestTenant(prisma, 'autoscan-sales-order');
    token = createTestAuthToken(app.get(AuthService), tenant);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await activateTestSite(prisma, tenant, siteId);
    binR12 = await createPickBin(tp(), tenant.tenantId, siteId, 'R-12');
    await seedReadySellerAndAccountingProfile(tp(), tenant.tenantId);
    customerId = (await seedInvoiceReadyCustomer(tp(), tenant.tenantId)).id;
    clerk = await seed(['CUSTOMER_ORDER'], 'ADMIN');
    mechanic = await seed(['CUSTOMER_ORDER'], 'TECH');
    accountant = await seed(['CUSTOMER_ORDER'], 'ACCOUNTING');
    disabled = await seed(['ARTICLE_STORAGE_INFO'], 'ADMIN');
  });

  afterAll(async () => {
    await teardownTestSuite(app, prisma, tenant);
  });

  /** A fresh article per test with 5 units in R-12. */
  beforeEach(async () => {
    itemId = await createStockedPart({
      tenantPrisma: tp(),
      tenantId: tenant.tenantId,
      ledger,
      inSession,
      binId: binR12,
      skuPrefix: 'AUT1205',
    });
  });

  const call = (
    scanner: Scanner,
    operation: string,
    fields: Record<string, string> = {},
  ) =>
    callSoapOperation(app, scanner, operation, {
      UserId: scanner.userId,
      StorageLocation: 'PARTS',
      ...fields,
    });

  type Fixture = {
    orderId: string;
    orderNumber: string;
    lineId: string;
    target: number;
  };

  /** A confirmed sales order of the site with one article line of `quantity`. */
  async function fixture(quantity = 3): Promise<Fixture> {
    const created = await createOrder(quantity);
    const order = await tp().salesOrder.update({
      where: { id: created.orderId },
      data: { status: 'CONFIRMED', site_id: siteId },
    });
    return {
      orderId: order.id,
      orderNumber: order.order_number,
      lineId: created.itemIds[0],
      target: quantity,
    };
  }

  const update = (
    scanner: Scanner,
    f: Fixture,
    actual: string,
    target = String(f.target),
    lineId = f.lineId,
  ) =>
    call(scanner, 'UpdateCustomerOrderLineItem', {
      CustomerOrderId: f.orderId,
      CustomerOrderLineItemId: lineId,
      TargetQuantity: target,
      ActualQuantity: actual,
    });

  const statusOf = async (orderId: string) =>
    (await tp().salesOrder.findFirstOrThrow({ where: { id: orderId } })).status;

  const lineCount = (orderId: string) =>
    tp().salesOrderItem.count({ where: { sales_order_id: orderId } });

  const saleIssues = () =>
    tp().inventoryTransaction.count({
      where: { item_id: itemId, type: TransactionType.SALE_ISSUE },
    });

  const lineOf = (result: Result, lineId: string) =>
    asList<Result>(
      result['CustomerOrder']?.CustomerOrderArticleLineItems
        ?.CustomerOrderArticleLineItem,
    ).find((l) => l['Id'] === lineId);

  /** `reconcileStock` and `verifyLedgerIntegrity` stay green for the article's bin and KOM. */
  async function expectBooksClean() {
    const kom = await komId();
    await inSession(async () => {
      for (const location of [binR12, kom]) {
        expect(await ledger.verifyLedgerIntegrity(itemId, location)).toBe(true);
        const stock = await tp().inventoryStock.findFirst({
          where: { catalog_item_id: itemId, location_id: location },
        });
        if (stock) await atp.reconcileStock(stock.id);
      }
    });
  }

  it('1: picking 2 of 3 on the scanner holds 2 reserved on KOM and the line shows 2', async () => {
    const f = await fixture(3);

    const result = await update(clerk, f, '2');

    expect(result['StatusCode']).toBe('0');
    expect(result['LineItem']).toMatchObject({
      Id: f.lineId,
      TargetQuantity: '3.000',
      ActualQuantity: '2.000',
    });
    const kom = await komId();
    expect(await stockAt(kom)).toEqual({ onHand: 2, reserved: 2 });
    // AUT-3363: the confirmed order keeps holding the unit that is not picked yet.
    expect(await stockAt(binR12)).toEqual({ onHand: 3, reserved: 1 });
    const after = await call(clerk, 'GetCustomerOrder', {
      Number: `S:${f.orderNumber}`,
    });
    expect(lineOf(after, f.lineId)).toMatchObject({
      ActualQuantity: '2.000',
      ActualStorageCodes: { string: 'KOM' },
    });
    await expectBooksClean();
  });

  it.each([
    { ordered: 5, onThatBin: 'the last units' },
    { ordered: 3, onThatBin: 'part of the bin' },
  ])(
    'names the bin of the order\'s own reservation, which holds $onThatBin (AUT-3363)',
    async ({ ordered }) => {
      const created = await createOrder(ordered);
      await tp().salesOrder.update({
        where: { id: created.orderId },
        data: { site_id: siteId },
      });
      // Confirmed through the API, so the order really holds the stock.
      await http('patch', `/sales-orders/${created.orderId}`)
        .send({ status: 'CONFIRMED' })
        .expect(200);

      const shown = await call(clerk, 'GetCustomerOrder', {
        Id: created.orderId,
      });

      const bins = asList<Result>(
        lineOf(shown, created.itemIds[0])?.['StoragesToPickFrom']
          .LineItemStorageInfo,
      );
      expect(bins[0]).toMatchObject({ Code: 'R-12', Quantity: '5.000' });
    },
  );

  it('2: sending 1 afterwards releases 1 to its source bin', async () => {
    const f = await fixture(3);
    await update(clerk, f, '2');

    const result = await update(clerk, f, '1');

    expect(result['StatusCode']).toBe('0');
    expect(result['LineItem']['ActualQuantity']).toBe('1.000');
    expect(await stockAt(await komId())).toEqual({ onHand: 1, reserved: 1 });
    expect(await stockAt(binR12)).toEqual({ onHand: 4, reserved: 2 });
    const picks = await tp().salesOrderItemPick.findMany({
      where: { sales_order_item_id: f.lineId },
    });
    expect(picks.reduce((sum, p) => sum + Number(p.released_quantity), 0)).toBe(
      1,
    );
    await expectBooksClean();
  });

  it('3: finishing a fully picked order completes it and never invoices or issues a sale', async () => {
    const f = await fixture(3);
    const ledgerRowsBefore = await tp().inventoryTransaction.count({
      where: { item_id: itemId },
    });

    const init = await call(clerk, 'InitCustomerOrder', { Id: f.orderId });
    expect(init['StatusCode']).toBe('0');
    expect(await statusOf(f.orderId)).toBe('IN_PROGRESS');
    await update(clerk, f, '3');
    const finish = await call(clerk, 'FinishCustomerOrder', { Id: f.orderId });

    expect(finish['StatusCode']).toBe('0');
    expect(await statusOf(f.orderId)).toBe('COMPLETED');
    expect(await saleIssues()).toBe(0);
    expect(
      await tp().invoice.count({ where: { sales_order_id: f.orderId } }),
    ).toBe(0);
    // Only the pick's own two moves (out of the bin, into KOM) were posted.
    expect(
      await tp().inventoryTransaction.count({ where: { item_id: itemId } }),
    ).toBe(ledgerRowsBefore + 2);
    expect(await stockAt(await komId())).toEqual({ onHand: 3, reserved: 3 });
    await expectBooksClean();
  });

  it('3b: finishing a short order keeps it IN_PROGRESS and shows a notice for the short line', async () => {
    const f = await fixture(3);
    await call(clerk, 'InitCustomerOrder', { Id: f.orderId });
    await update(clerk, f, '1');

    const finish = await call(clerk, 'FinishCustomerOrder', { Id: f.orderId });
    const shown = await call(clerk, 'GetCustomerOrder', { Id: f.orderId });
    const summaries = await call(clerk, 'GetCustomerOrderSummaries', {
      Type: 'PartSalesOrder',
    });

    expect(finish['StatusCode']).toBe('0');
    expect(await statusOf(f.orderId)).toBe('IN_PROGRESS');
    expect(shown['CustomerOrder']['Notices']['DocumentNotice']).toMatchObject({
      Priority: 'Warning',
    });
    const summary = asList<Result>(
      summaries['CustomerOrderSummaries']?.CustomerOrderSummary,
    ).find((s) => s['Number'] === `S:${f.orderNumber}`);
    expect(summary?.['NoticeSummary']).toMatchObject({ Priority: 'Warning' });
  });

  it('3c: finishing above the credit limit is refused and the order stays IN_PROGRESS', async () => {
    const f = await fixture(3);
    await call(clerk, 'InitCustomerOrder', { Id: f.orderId });
    await update(clerk, f, '3');
    const setLimit = (credit_limit: number | null) =>
      tp().customer.update({
        where: { id: customerId },
        data: { credit_limit },
      });
    await setLimit(0.01);

    const finish = await call(clerk, 'FinishCustomerOrder', { Id: f.orderId });
    await setLimit(null);

    expect(finish['StatusCode']).toBe('A20713');
    expect(await statusOf(f.orderId)).toBe('IN_PROGRESS');
  });

  it('4: a free-text line is not sent and does not block finishing', async () => {
    const f = await fixture(2);
    await tp().salesOrderItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sales_order_id: f.orderId,
        description: 'Disposal fee',
        quantity: 1,
        unit_price: 5,
        total: 5,
      },
    });

    const shown = await call(clerk, 'GetCustomerOrder', {
      Number: `S:${f.orderNumber}`,
    });
    await call(clerk, 'InitCustomerOrder', { Id: f.orderId });
    await update(clerk, f, '2');
    await call(clerk, 'FinishCustomerOrder', { Id: f.orderId });

    expect(
      asList(
        shown['CustomerOrder']?.CustomerOrderArticleLineItems
          ?.CustomerOrderArticleLineItem,
      ),
    ).toHaveLength(1);
    expect(shown['CustomerOrder']['Number']).toBe(`S:${f.orderNumber}`);
    expect(shown['CustomerOrder']['DescriptiveNumber']).toBe(f.orderNumber);
    expect(await statusOf(f.orderId)).toBe('COMPLETED');
  });

  it('5: an invoiced order disappears from the scanner list and releases nothing it did not pick', async () => {
    const f = await fixture(3);
    await update(clerk, f, '3');
    const listed = async () =>
      asList<Result>(
        (
          await call(clerk, 'GetCustomerOrderSummaries', {
            Type: 'PartSalesOrder',
          })
        )['CustomerOrderSummaries']?.CustomerOrderSummary,
      ).some((s) => s['Number'] === `S:${f.orderNumber}`);
    expect(await listed()).toBe(true);

    const draft = await http(
      'post',
      `/sales-orders/${f.orderId}/create-invoice`,
    )
      .send()
      .expect(201);
    await http('put', `/sales/invoices/${draft.body.id}/finalize`)
      .send()
      .expect(200);

    expect(await listed()).toBe(false);
    const read = await call(clerk, 'GetCustomerOrder', { Id: f.orderId });
    const write = await update(clerk, f, '1');
    const byNumber = await call(clerk, 'GetCustomerOrder', {
      Number: `S:${f.orderNumber}`,
    });
    for (const refused of [read, write, byNumber]) {
      expect(refused['StatusCode']).toBe('A20715');
      expect(refused['DisplayMessage']).toMatch(/verrechnet|invoiced/i);
    }
    expect(await statusOf(f.orderId)).toBe('INVOICED');
    expect(await stockAt(await komId())).toEqual({ onHand: 0, reserved: 0 });
    await expectBooksClean();
  });

  it('AUT-3372: a draft order is named as a draft, not as unknown', async () => {
    const f = await fixture(3);
    await tp().salesOrder.update({
      where: { id: f.orderId },
      data: { status: 'DRAFT' },
    });

    const byNumber = await call(clerk, 'GetCustomerOrder', {
      Number: `S:${f.orderNumber}`,
    });
    const picked = await update(clerk, f, '1');

    for (const result of [byNumber, picked]) {
      expect(result['StatusCode']).toBe('A20714');
      expect(result['DisplayMessage']).toMatch(/Entwurf|draft/i);
    }
    expect(await stockAt(binR12)).toEqual({ onHand: 5, reserved: 0 });
  });

  it('AUT-3372: the hidden order of a free invoice stays unknown', async () => {
    const f = await fixture(1);
    await tp().salesOrder.update({
      where: { id: f.orderId },
      data: { status: 'DRAFT', invoice_only: true },
    });

    const read = await call(clerk, 'GetCustomerOrder', {
      Number: `S:${f.orderNumber}`,
    });

    expect(read['StatusCode']).toBe('A40701');
  });

  it('AUT-3372: web and scanner picks mix on an order with an invoice draft, and issuing consumes them', async () => {
    const f = await fixture(3);
    await http('post', `/sales-orders/${f.orderId}/create-invoice`)
      .send()
      .expect(201);
    const draftId = (
      await tp().invoice.findFirstOrThrow({
        where: { sales_order_id: f.orderId },
      })
    ).id;

    await update(clerk, f, '1');
    await http('post', `/sales-orders/${f.orderId}/picks`)
      .send({ item_id: f.lineId })
      .expect(204);
    const shown = await call(clerk, 'GetCustomerOrder', {
      Number: `S:${f.orderNumber}`,
    });
    expect(lineOf(shown, f.lineId)?.['ActualQuantity']).toBe('3.000');
    const lowered = await update(clerk, f, '2');
    expect(lowered['StatusCode']).toBe('0');
    await http('post', `/sales-orders/${f.orderId}/picks`).send({}).expect(204);
    expect(await stockAt(await komId())).toEqual({ onHand: 3, reserved: 3 });
    await expectBooksClean();

    await http('put', `/sales/invoices/${draftId}/finalize`)
      .send()
      .expect(200);

    expect(await stockAt(await komId())).toEqual({ onHand: 0, reserved: 0 });
    expect(await stockAt(binR12)).toEqual({ onHand: 2, reserved: 0 });
    const late = await http('post', `/sales-orders/${f.orderId}/picks`).send({});
    expect(late.status).toBe(422);
    expect(late.body.code).toBe('SALES_PICK_ORDER_CLOSED');
    await expectBooksClean();
  });

  it('6: replaying the same request, also in parallel, does not change the total', async () => {
    const f = await fixture(4);

    await update(clerk, f, '2');
    const replay = await update(clerk, f, '2');
    const parallel = await Promise.all([
      update(clerk, f, '3'),
      update(clerk, f, '3'),
    ]);

    expect(replay['LineItem']['ActualQuantity']).toBe('2.000');
    expect(parallel.map((r) => r['StatusCode'])).toEqual(['0', '0']);
    expect(await stockAt(await komId())).toEqual({ onHand: 3, reserved: 3 });
    const open = (
      await tp().salesOrderItemPick.findMany({
        where: { sales_order_item_id: f.lineId },
      })
    ).reduce(
      (sum, p) => sum + Number(p.quantity) - Number(p.released_quantity),
      0,
    );
    expect(open).toBe(3);
    await expectBooksClean();
  });

  it('7: over-issue, a changed target and adding an article are type-2 errors and create no line', async () => {
    const f = await fixture(3);

    const over = await update(clerk, f, '4');
    const changed = await update(clerk, f, '1', '5');
    const add = await call(clerk, 'AddCustomerOrderArticleLineItem', {
      CustomerOrderId: f.orderId,
      ArticleNumber: 'ANY',
    });

    expect(over['StatusCode']).toBe('A20703');
    expect(changed['StatusCode']).toBe('A20704');
    expect(add['StatusCode']).toBe('A20709');
    expect(add['DisplayMessage']).toMatch(/Verkaufsauftrag|sales order/i);
    expect(await lineCount(f.orderId)).toBe(1);
    expect(await stockAt(await komId())).toEqual({ onHand: 0, reserved: 0 });
  });

  it('AUT-3360: a cancelled order is refused by number and by id and is in no summary', async () => {
    const f = await fixture(3);
    await update(clerk, f, '1');
    await http('post', `/sales-orders/${f.orderId}/cancel`)
      .send({ reason: 'Kunde hat abgesagt' })
      .expect(200);

    const byNumber = await call(clerk, 'GetCustomerOrder', {
      Number: `S:${f.orderNumber}`,
    });
    const picked = await update(clerk, f, '2');
    const init = await call(clerk, 'InitCustomerOrder', { Id: f.orderId });
    const summaries = await call(clerk, 'GetCustomerOrderSummaries', {
      Type: 'PartSalesOrder',
    });

    for (const result of [byNumber, picked, init]) {
      expect(result['StatusCode']).toBe('A20712');
      expect(result['DisplayMessage']).toMatch(/storniert|cancelled/i);
    }
    const numbers = asList<Result>(
      summaries['CustomerOrderSummaries']?.CustomerOrderSummary,
    ).map((s) => s['Number']);
    expect(numbers).not.toContain(`S:${f.orderNumber}`);
    expect(await statusOf(f.orderId)).toBe('CANCELLED');
    expect(await stockAt(binR12)).toEqual({ onHand: 5, reserved: 0 });
    await expectBooksClean();
  });

  it('AUT-4530: a handed over order is refused by number and by id and is in no summary', async () => {
    const f = await fixture(3);
    await tp().salesOrder.update({
      where: { id: f.orderId },
      data: { status: 'DELIVERED' },
    });

    const byNumber = await call(clerk, 'GetCustomerOrder', {
      Number: `S:${f.orderNumber}`,
    });
    const picked = await update(clerk, f, '2');
    const init = await call(clerk, 'InitCustomerOrder', { Id: f.orderId });
    const summaries = await call(clerk, 'GetCustomerOrderSummaries', {
      Type: 'PartSalesOrder',
    });

    for (const result of [byNumber, picked, init]) {
      expect(result['StatusCode']).toBe('A20716');
      expect(result['DisplayMessage']).toMatch(/übergeben|handed over/i);
    }
    const numbers = asList<Result>(
      summaries['CustomerOrderSummaries']?.CustomerOrderSummary,
    ).map((s) => s['Number']);
    expect(numbers).not.toContain(`S:${f.orderNumber}`);
    expect(await statusOf(f.orderId)).toBe('DELIVERED');
    expect(await stockAt(binR12)).toEqual({ onHand: 5, reserved: 0 });
  });

  it('8: not enough free stock is a type-2 error and picks nothing', async () => {
    const f = await fixture(9);

    const result = await update(clerk, f, '9');

    expect(result['StatusCode']).toBe('A20710');
    expect(await stockAt(binR12)).toEqual({ onHand: 5, reserved: 0 });
    expect(await stockAt(await komId())).toEqual({ onHand: 0, reserved: 0 });
  });

  it('9: DeliverAll picks every open line, or nothing when one line cannot be picked completely', async () => {
    const other = await createStockedPart({
      tenantPrisma: tp(),
      tenantId: tenant.tenantId,
      ledger,
      inSession,
      binId: binR12,
      skuPrefix: 'AUT1205B',
    });
    const f = await fixture(2);
    const second = await tp().salesOrderItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sales_order_id: f.orderId,
        catalog_item_id: other,
        description: 'Second part',
        quantity: 9,
        unit_price: 1,
        total: 9,
      },
    });

    const refused = await call(clerk, 'DeliverAllCustomerOrderLineItems', {
      CustomerOrderId: f.orderId,
    });
    expect(refused['StatusCode']).toBe('A20708');
    expect(await stockAt(binR12)).toEqual({ onHand: 5, reserved: 0 });

    await tp().salesOrderItem.update({
      where: { id: second.id },
      data: { quantity: 3 },
    });
    const done = await call(clerk, 'DeliverAllCustomerOrderLineItems', {
      CustomerOrderId: f.orderId,
    });
    const shown = await call(clerk, 'GetCustomerOrder', { Id: f.orderId });

    expect(done['StatusCode']).toBe('0');
    expect(lineOf(shown, f.lineId)?.['ActualQuantity']).toBe('2.000');
    expect(lineOf(shown, second.id)?.['ActualQuantity']).toBe('3.000');
    expect(await saleIssues()).toBe(0);
  });

  it('10: summaries list the open sales order with its quantities; orders without a site are not shown', async () => {
    const f = await fixture(3);
    await update(clerk, f, '1');
    const withoutSite = await fixture(1);
    await tp().salesOrder.update({
      where: { id: withoutSite.orderId },
      data: { site_id: null },
    });

    const result = await call(clerk, 'GetCustomerOrderSummaries', {
      Type: 'PartSalesOrder',
    });
    const numbers = asList<Result>(
      result['CustomerOrderSummaries']?.CustomerOrderSummary,
    ).map((s) => s['Number']);
    const read = await call(clerk, 'GetCustomerOrder', {
      Number: `S:${withoutSite.orderNumber}`,
    });

    expect(result['StatusCode']).toBe('0');
    expect(result['Type']).toBe('PartSalesOrder');
    expect(numbers).toContain(`S:${f.orderNumber}`);
    expect(numbers).not.toContain(`S:${withoutSite.orderNumber}`);
    expect(
      asList<Result>(
        result['CustomerOrderSummaries'].CustomerOrderSummary,
      ).find((s) => s['Number'] === `S:${f.orderNumber}`),
    ).toMatchObject({
      DescriptiveNumber: f.orderNumber,
      ActualQuantity: '1.000',
      TargetQuantity: '3.000',
    });
    expect(read['StatusCode']).toBe('A40701');
  });

  it('11: Init is guarded: it only moves CONFIRMED to IN_PROGRESS', async () => {
    const f = await fixture(1);

    await call(clerk, 'InitCustomerOrder', { Id: f.orderId });
    await call(clerk, 'InitCustomerOrder', { Id: f.orderId });

    expect(await statusOf(f.orderId)).toBe('IN_PROGRESS');
  });

  it('12: role matrix: a mechanic is refused everywhere, accounting may read but not pick', async () => {
    const f = await fixture(3);

    const mechanicRead = await call(mechanic, 'GetCustomerOrder', {
      Number: `S:${f.orderNumber}`,
    });
    const mechanicPick = await update(mechanic, f, '1');
    const accountingRead = await call(accountant, 'GetCustomerOrder', {
      Number: `S:${f.orderNumber}`,
    });
    const accountingPick = await update(accountant, f, '1');
    const accountingInit = await call(accountant, 'InitCustomerOrder', {
      Id: f.orderId,
    });

    expect(mechanicRead['StatusCode']).toBe('A30904');
    expect(mechanicPick['StatusCode']).toBe('A30904');
    expect(accountingRead['StatusCode']).toBe('0');
    expect(accountingPick['StatusCode']).toBe('A30904');
    expect(accountingInit['StatusCode']).toBe('A30904');
    expect(await statusOf(f.orderId)).toBe('CONFIRMED');
    expect(await stockAt(await komId())).toEqual({ onHand: 0, reserved: 0 });
  });

  it('13: with the module customer_orders off every operation is a type-3 error', async () => {
    const f = await fixture(1);

    const read = await call(disabled, 'GetCustomerOrder', {
      Number: `S:${f.orderNumber}`,
    });
    const write = await update(disabled, f, '1');
    const list = await call(disabled, 'GetCustomerOrderSummaries', {
      Type: 'PartSalesOrder',
    });

    expect(read['StatusCode']).toBe('A30903');
    expect(write['StatusCode']).toBe('A30903');
    expect(list['StatusCode']).toBe('A30903');
    expect(await statusOf(f.orderId)).toBe('CONFIRMED');
  });

  it('14: a plain number resolves to a sales order when no workshop order has it', async () => {
    const f = await fixture(1);
    const unique = randomUUID().slice(0, 6);

    const plain = await call(clerk, 'GetCustomerOrder', {
      Number: f.orderNumber,
    });
    const unknown = await call(clerk, 'GetCustomerOrder', {
      Number: `S:NOPE-${unique}`,
    });

    expect(plain['StatusCode']).toBe('0');
    expect(plain['CustomerOrder']['Id']).toBe(f.orderId);
    expect(unknown['StatusCode']).toBe('A40701');
  });
});
