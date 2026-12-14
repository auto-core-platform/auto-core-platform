import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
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
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type Result = Record<string, any>;
type Scanner = SeededScanner & { userId: string };

const asList = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

const text = (value: unknown): string => String(value);

describe('autoscan workshop orders as ServiceOrder (e2e, AUT-1201)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let mainSiteId: string;
  let adminToken: string;
  let customerId: string;
  let clerk: Scanner;
  let mechanic: Scanner;
  let disabled: Scanner;

  const tp = () => createTenantAwarePrisma(prisma, tenant.tenantId);

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'autoscan-service-order');
    mainSiteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    adminToken = createTestAuthToken(app.get(AuthService), tenant);
    customerId = (
      await tp().customer.create({
        data: {
          address_street: 'Teststraße 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
          tenant_id: tenant.tenantId,
          first_name: 'Erika',
          last_name: 'Werkstatt',
          type: 'PRIVATE',
        },
      })
    ).id;
    clerk = await seed(['CUSTOMER_ORDER'], 'ADMIN');
    mechanic = await seed(['CUSTOMER_ORDER'], 'TECH');
    disabled = await seed(['ARTICLE_STORAGE_INFO'], 'ADMIN');
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  async function seed(modules: string[], role: 'ADMIN' | 'TECH') {
    const scanner = await seedScannerIntegration(prisma, tenant, {
      modules,
      name: `AS-5a ${role}`,
    });
    await mapScannerStorage(prisma, tenant, scanner, {
      storageCode: 'PARTS',
      siteId: mainSiteId,
    });
    const userId = await linkScannerUser(prisma, tenant, scanner, {
      role,
      siteId: mainSiteId,
    });
    return { ...scanner, userId };
  }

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

  const location = async (code: string, type: 'bin' | 'staging_tote') =>
    (
      await tp().storageLocation.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: mainSiteId,
          code,
          name: code,
          type,
        },
      })
    ).id;

  type Fixture = {
    orderId: string;
    orderNumber: string;
    taskId: string;
    lineId: string;
    itemId: string;
    sku: string;
    binId: string;
    binCode: string;
    reservationId: string;
  };

  /** A workshop order through the web API with one task and `quantity` reserved from a fresh bin. */
  async function fixture(
    quantity = 4,
    options: { onHand?: number } = {},
  ): Promise<Fixture> {
    const stamp = randomUUID().slice(0, 8);
    const sku = `AS5A-${stamp}`;
    const binId = await location(`BIN-${stamp}`, 'bin');
    await location(`TOTE-${stamp}`, 'staging_tote');
    const item = await tp().catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku,
        name: `Oil filter ${stamp}`,
        cost_price: 5,
        retail_price: 9,
      },
    });
    const vehicle = await tp().vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        vin: `VIN-${randomUUID()}`,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        customer_id: customerId,
      },
    });
    const orderId = (
      await request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          customerId,
          vehicleId: vehicle.id,
          odometer: 50000,
          fuelLevel: 80,
          notes: 'AUT-1201',
        })
        .expect(201)
    ).body.id as string;
    const taskId = (
      await request(app.getHttpServer())
        .post(`/api/workshop/orders/${orderId}/tasks`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ title: 'Inspection' })
        .expect(201)
    ).body.id as string;
    const order = await tp().workshopOrder.findFirstOrThrow({
      where: { id: orderId },
    });
    const line = await addLine(taskId, item.id, sku, quantity);
    const reservation = await tp().partsReservation.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_line_item_id: line.id,
        location_id: binId,
        kind: 'ON_HAND',
        quantity,
      },
    });
    await tp().inventoryStock.create({
      data: {
        tenant_id: tenant.tenantId,
        catalog_item_id: item.id,
        site_id: mainSiteId,
        location_id: binId,
        quantity_on_hand: options.onHand ?? quantity + 6,
        quantity_reserved: quantity,
      },
    });
    return {
      orderId,
      orderNumber: order.order_number,
      taskId,
      lineId: line.id,
      itemId: item.id,
      sku,
      binId,
      binCode: `BIN-${stamp}`,
      reservationId: reservation.id,
    };
  }

  const addLine = (
    taskId: string,
    itemId: string,
    sku: string,
    quantity: number,
  ) =>
    tp().workshopTaskLineItem.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_id: taskId,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        item_no: sku,
        description: 'Oil filter',
        quantity,
        unit_price: 9,
        catalog_item_id: itemId,
      },
    });

  const update = (
    scanner: Scanner,
    f: Fixture,
    actual: string,
    target = '4',
    lineId = f.lineId,
  ) =>
    call(scanner, 'UpdateCustomerOrderLineItem', {
      CustomerOrderId: f.orderId,
      CustomerOrderLineItemId: lineId,
      TargetQuantity: target,
      ActualQuantity: actual,
    });

  const staged = async (reservationId: string) =>
    Number(
      (
        await tp().partsReservation.findFirstOrThrow({
          where: { id: reservationId },
        })
      ).quantity_staged,
    );

  const toteOf = async (orderId: string) => {
    const order = await tp().workshopOrder.findFirstOrThrow({
      where: { id: orderId },
    });
    return order.staging_location_id;
  };

  const stockAt = async (itemId: string, locationId: string) =>
    Number(
      (
        await tp().inventoryStock.findFirst({
          where: { catalog_item_id: itemId, location_id: locationId },
        })
      )?.quantity_on_hand ?? 0,
    );

  const consumptionRows = (itemId: string) =>
    tp().inventoryTransaction.count({
      where: { item_id: itemId, type: 'WORKSHOP_CONSUMPTION' },
    });

  const lineOf = (result: Result, lineId: string) =>
    asList<Result>(
      result['CustomerOrder']?.CustomerOrderArticleLineItems
        ?.CustomerOrderArticleLineItem,
    ).find((l) => l['Id'] === lineId);

  it('1: issuing 2 of 4 reserved filters stages 2 in the tote and the response shows 2', async () => {
    const f = await fixture(4);

    const result = await update(clerk, f, '2');

    expect(result['StatusCode']).toBe('0');
    expect(result['LineItem']).toMatchObject({
      Id: f.lineId,
      Number: f.sku,
      TargetQuantity: '4.000',
      ActualQuantity: '2.000',
      CustomerOrderJob: { Number: f.taskId, DescriptiveNumber: '1' },
    });
    expect(await staged(f.reservationId)).toBe(2);
    const toteId = await toteOf(f.orderId);
    expect(toteId).not.toBeNull();
    expect(await stockAt(f.itemId, toteId!)).toBe(2);
    expect(await stockAt(f.itemId, f.binId)).toBe(8);

    const after = await call(clerk, 'GetCustomerOrder', {
      Number: `W:${f.orderNumber}`,
    });
    expect(lineOf(after, f.lineId)).toMatchObject({
      TargetQuantity: '4.000',
      ActualQuantity: '2.000',
    });
  });

  it('2: a repeated or stale request and a drawer pick in between issue only the missing part', async () => {
    const f = await fixture(4);
    await update(clerk, f, '2');

    const drawer = await request(app.getHttpServer())
      .post(`/api/workshop/orders/${f.orderId}/pick-parts`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        destinationLocationId: await toteOf(f.orderId),
        items: [{ workshopTaskLineItemId: f.lineId, quantity: 1 }],
      })
      .expect(201);
    expect(drawer.body.movedLines).toHaveLength(1);

    const result = await update(clerk, f, '4');

    expect(result['StatusCode']).toBe('0');
    expect(result['LineItem']['ActualQuantity']).toBe('4.000');
    expect(await staged(f.reservationId)).toBe(4);
    expect(await stockAt(f.itemId, (await toteOf(f.orderId))!)).toBe(4);
    const retry = await update(clerk, f, '4');
    expect(retry['LineItem']['ActualQuantity']).toBe('4.000');
    expect(await staged(f.reservationId)).toBe(4);
  });

  it('2b: a drawer pick racing the scanner never issues more than the target', async () => {
    const f = await fixture(4);
    await update(clerk, f, '2');
    const tote = await toteOf(f.orderId);

    const [scanner, drawer] = await Promise.all([
      update(clerk, f, '4'),
      request(app.getHttpServer())
        .post(`/api/workshop/orders/${f.orderId}/pick-parts`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          destinationLocationId: tote,
          items: [{ workshopTaskLineItemId: f.lineId, quantity: 1 }],
        }),
    ]);

    // The scanner total is absolute, so it succeeds whether the drawer pick commits before or after it.
    expect(scanner['StatusCode']).toBe('0');
    expect([201, 409, 422]).toContain(drawer.status);
    expect(await staged(f.reservationId)).toBe(4);
    expect(await stockAt(f.itemId, tote!)).toBe(4);
    expect(await stockAt(f.itemId, f.binId)).toBe(6);
  });

  it('3: lowering ActualQuantity is a type-2 error and nothing changes', async () => {
    const f = await fixture(4);
    await update(clerk, f, '3');

    const result = await update(clerk, f, '1');

    expect(result['StatusCode']).toBe('A20702');
    expect(result['DisplayMessage']).toMatch(/Reservierung|reservation/i);
    expect(await staged(f.reservationId)).toBe(3);
    expect(await stockAt(f.itemId, (await toteOf(f.orderId))!)).toBe(3);
  });

  it('3b: over-issue and a changed TargetQuantity are type-2 errors', async () => {
    const f = await fixture(4);

    const over = await update(clerk, f, '5');
    const changed = await update(clerk, f, '2', '6');

    expect(over['StatusCode']).toBe('A20703');
    expect(changed['StatusCode']).toBe('A20704');
    expect(await staged(f.reservationId)).toBe(0);
    expect(await toteOf(f.orderId)).toBeNull();
  });

  it('4: a requisition line that is not received shows a warning and is not issuable', async () => {
    const f = await fixture(4);
    const item = await tp().catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `AS5A-REQ-${randomUUID().slice(0, 8)}`,
        name: 'Ordered part',
        cost_price: 5,
        retail_price: 9,
      },
    });
    const line = await addLine(f.taskId, item.id, item.sku, 2);
    await tp().partsReservation.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_line_item_id: line.id,
        kind: 'REQUISITION',
        status: 'ORDERED',
        quantity: 2,
      },
    });

    const order = await call(clerk, 'GetCustomerOrder', {
      Number: `W:${f.orderNumber}`,
    });
    const refused = await update(clerk, f, '1', '2', line.id);

    const notices = asList<Result>(
      order['CustomerOrder'].Notices?.DocumentNotice,
    );
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ Priority: 'Warning' });
    expect(text(notices[0]['Title'])).toContain('Ordered part');
    expect(lineOf(order, line.id)).toMatchObject({ ActualQuantity: '0.000' });
    expect(refused['StatusCode']).toBe('A20706');
    const summaries = await call(clerk, 'GetCustomerOrderSummaries');
    const summary = asList<Result>(
      summaries['CustomerOrderSummaries']?.CustomerOrderSummary,
    ).find((s) => s['Number'] === `W:${f.orderNumber}`);
    expect(summary?.['NoticeSummary']).toMatchObject({ Priority: 'Warning' });
  });

  it('5: DeliverAll with one short line issues nothing; with all lines available it issues all', async () => {
    const f = await fixture(4);
    const item = await tp().catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `AS5A-SHORT-${randomUUID().slice(0, 8)}`,
        name: 'Short part',
        cost_price: 5,
        retail_price: 9,
      },
    });
    const short = await addLine(f.taskId, item.id, item.sku, 2);
    const reservation = await tp().partsReservation.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_line_item_id: short.id,
        kind: 'REQUISITION',
        status: 'OPEN',
        quantity: 2,
      },
    });

    const refused = await call(clerk, 'DeliverAllCustomerOrderLineItems', {
      CustomerOrderId: f.orderId,
    });

    expect(refused['StatusCode']).toBe('A20708');
    expect(await staged(f.reservationId)).toBe(0);
    expect(await toteOf(f.orderId)).toBeNull();

    await tp().partsReservation.update({
      where: { id: reservation.id },
      data: { status: 'CANCELLED' },
    });
    const done = await call(clerk, 'DeliverAllCustomerOrderLineItems', {
      CustomerOrderId: f.orderId,
    });
    expect(done['StatusCode']).toBe('0');
    expect(await staged(f.reservationId)).toBe(4);
    expect(await consumptionRows(f.itemId)).toBe(0);
  });

  it('5b: DeliverAll rolls back every line when one line has no stock row to take from', async () => {
    const f = await fixture(4);
    const item = await tp().catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `AS5A-EMPTY-${randomUUID().slice(0, 8)}`,
        name: 'Missing part',
        cost_price: 5,
        retail_price: 9,
      },
    });
    const empty = await addLine(f.taskId, item.id, item.sku, 2);
    await tp().partsReservation.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_line_item_id: empty.id,
        location_id: f.binId,
        kind: 'ON_HAND',
        quantity: 2,
      },
    });
    const result = await call(clerk, 'DeliverAllCustomerOrderLineItems', {
      CustomerOrderId: f.orderId,
    });

    expect(result['StatusCode']).toMatch(/^A2/);
    expect(await staged(f.reservationId)).toBe(0);
    expect(await stockAt(f.itemId, f.binId)).toBe(10);
  });

  it('6: a plain number that is a sales and a workshop order is a type-1 error', async () => {
    const f = await fixture(1);
    await tp().salesOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: mainSiteId,
        order_number: f.orderNumber,
        customer_id: customerId,
        status: 'CONFIRMED',
        total_amount: 10,
      },
    });

    const plain = await call(clerk, 'GetCustomerOrder', {
      Number: f.orderNumber,
    });
    const prefixed = await call(clerk, 'GetCustomerOrder', {
      Number: `W:${f.orderNumber}`,
    });

    expect(plain['StatusCode']).toBe('A10702');
    expect(prefixed['StatusCode']).toBe('0');
    expect(prefixed['CustomerOrder']['Number']).toBe(`W:${f.orderNumber}`);
    expect(prefixed['CustomerOrder']['DescriptiveNumber']).toBe(f.orderNumber);
  });

  it('6b: a plain workshop number alone resolves; an unknown number is type 4', async () => {
    const f = await fixture(1);

    const plain = await call(clerk, 'GetCustomerOrder', {
      Number: f.orderNumber,
    });
    const unknown = await call(clerk, 'GetCustomerOrder', {
      Number: 'W:NOPE-0',
    });

    expect(plain['StatusCode']).toBe('0');
    expect(plain['CustomerOrder']['Id']).toBe(f.orderId);
    expect(unknown['StatusCode']).toBe('A40701');
  });

  it('7: a mechanic without workshop.parts.pick gets a type-3 error and nothing is issued', async () => {
    const f = await fixture(4);

    const issue = await update(mechanic, f, '2');
    const deliver = await call(mechanic, 'DeliverAllCustomerOrderLineItems', {
      CustomerOrderId: f.orderId,
    });

    expect(issue['StatusCode']).toBe('A30904');
    expect(deliver['StatusCode']).toBe('A30904');
    expect(await staged(f.reservationId)).toBe(0);
  });

  it('7b: with the module off every customer order operation is type 3', async () => {
    const f = await fixture(1);

    const read = await call(disabled, 'GetCustomerOrder', {
      Number: `W:${f.orderNumber}`,
    });
    const write = await update(disabled, f, '1', '1');

    expect(read['StatusCode']).toBe('A30903');
    expect(write['StatusCode']).toBe('A30903');
  });

  it('8: summaries default to ServiceOrder and list the open order with its quantities', async () => {
    const f = await fixture(4);
    await update(clerk, f, '1');

    const result = await call(clerk, 'GetCustomerOrderSummaries');

    expect(result['StatusCode']).toBe('0');
    expect(result['Type']).toBe('ServiceOrder');
    const summary = asList<Result>(
      result['CustomerOrderSummaries']?.CustomerOrderSummary,
    ).find((s) => s['Number'] === `W:${f.orderNumber}`);
    expect(summary).toMatchObject({
      DescriptiveNumber: f.orderNumber,
      CustomerName: 'Erika Werkstatt',
      ActualQuantity: '1.000',
      TargetQuantity: '4.000',
    });
  });

  it('8b: the sales type lists no order without article lines, a completed workshop order is not listed, an unknown type is type 1', async () => {
    const f = await fixture(1);
    await tp().workshopOrder.update({
      where: { id: f.orderId },
      data: { status: 'COMPLETED' },
    });

    const workshop = await call(clerk, 'GetCustomerOrderSummaries', {
      Type: 'ServiceOrder',
    });
    const sales = await call(clerk, 'GetCustomerOrderSummaries', {
      Type: 'PartSalesOrder',
    });
    const unknown = await call(clerk, 'GetCustomerOrderSummaries', {
      Type: 'BranchOrder',
    });

    expect(
      asList<Result>(
        workshop['CustomerOrderSummaries']?.CustomerOrderSummary,
      ).some((s) => s['Number'] === `W:${f.orderNumber}`),
    ).toBe(false);
    expect(sales['StatusCode']).toBe('0');
    expect(sales['Type']).toBe('PartSalesOrder');
    expect(
      asList(sales['CustomerOrderSummaries']?.CustomerOrderSummary),
    ).toEqual([]);
    expect(unknown['StatusCode']).toBe('A10701');
  });

  it('9: GetCustomerOrder shows the jobs, lines and the bins to take from', async () => {
    const f = await fixture(4);

    const result = await call(clerk, 'GetCustomerOrder', {
      Number: `W:${f.orderNumber}`,
    });

    const order = result['CustomerOrder'] as Result;
    expect(order['CustomerName']).toBe('Erika Werkstatt');
    expect(order['RequiresArticleAddingConfirmation']).toBe('false');
    expect(asList<Result>(order['CustomerOrderJobs'].CustomerOrderJob)).toEqual(
      [{ Number: f.taskId, DescriptiveNumber: '1', Name: 'Inspection' }],
    );
    const line = lineOf(result, f.lineId)!;
    expect(line['ActualStorageCodes']).toBe('');
    const bins = asList<Result>(line['StoragesToPickFrom'].LineItemStorageInfo);
    expect(bins[0]).toMatchObject({
      Code: f.binCode,
      Name: f.binCode,
      Quantity: '4.000',
    });
  });

  it('10: Init, Finish and DeliverAll never consume or invoice; Add is refused', async () => {
    const f = await fixture(4);

    const init = await call(clerk, 'InitCustomerOrder', { Id: f.orderId });
    await update(clerk, f, '2');
    const finish = await call(clerk, 'FinishCustomerOrder', { Id: f.orderId });
    const add = await call(clerk, 'AddCustomerOrderArticleLineItem', {
      CustomerOrderId: f.orderId,
      ArticleNumber: f.sku,
    });

    expect(init['StatusCode']).toBe('0');
    expect(init['CustomerOrder']['Id']).toBe(f.orderId);
    expect(finish['StatusCode']).toBe('0');
    expect(add['StatusCode']).toBe('A20705');
    expect(add['DisplayMessage']).toMatch(/Werkstattauftrag|workshop order/i);
    expect(await consumptionRows(f.itemId)).toBe(0);
    expect(await staged(f.reservationId)).toBe(2);
    expect(
      (await tp().workshopOrder.findFirstOrThrow({ where: { id: f.orderId } }))
        .status,
    ).toBe('INTAKE');
  });

  it('11: the scanner takes the free tote with the lowest code and skips one another open order holds (AUT-2045)', async () => {
    const held = await location('AA-HELD', 'staging_tote');
    const free = await location('AB-FREE', 'staging_tote');
    const other = await fixture(4);
    await tp().workshopOrder.update({
      where: { id: other.orderId },
      data: { staging_location_id: held },
    });
    const f = await fixture(4);

    const result = await update(clerk, f, '2');

    expect(result['StatusCode']).toBe('0');
    expect(await toteOf(f.orderId)).toBe(free);
    expect(await stockAt(f.itemId, free)).toBe(2);
  });

  it('11b: without a free tote the scanner answers NO_TOTE (A20707) and issues nothing (AUT-2045)', async () => {
    const f = await fixture(4);
    const holder = await fixture(4);
    // Every staging tote of the site is gone except one that another open order holds.
    await tp().storageLocation.updateMany({
      where: { type: 'staging_tote', site_id: mainSiteId },
      data: { deletedAt: new Date() },
    });
    const only = await location('ZZ-ONLY', 'staging_tote');
    await tp().workshopOrder.update({
      where: { id: holder.orderId },
      data: { staging_location_id: only },
    });

    const result = await update(clerk, f, '2');

    expect(result['StatusCode']).toBe('A20707');
    expect(await toteOf(f.orderId)).toBeNull();
    expect(await staged(f.reservationId)).toBe(0);
  });
});
