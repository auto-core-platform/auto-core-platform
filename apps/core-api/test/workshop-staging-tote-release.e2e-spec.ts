import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createWorkshopInvoicingSuite,
  createWorkshopVehicle,
} from './helpers/workshop-invoicing-suite.js';
import { teardownTestApp } from './test-lifecycle.js';
import { resolveTestMainSiteId } from './tenant-test-utils.js';

const MIGRATION_PATH = resolve(
  process.cwd(),
  'prisma/migrations/20261230100000_aut4436_release_empty_staging_totes/migration.sql',
);

describe('A staging tote is free once nothing is staged in it (AUT-4436) (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let authToken: string;
  let customerId: string;
  let tenantId: string;
  let siteId: string;
  let binId: string;
  let toteA: string;
  let toteB: string;
  let sequence = 0;

  beforeAll(async () => {
    ({ app, basePrisma, prisma, tenantId, authToken, customerId } =
      await createWorkshopInvoicingSuite());
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const location = async (code: string, type: 'bin' | 'staging_tote') =>
      (
        await prisma.storageLocation.create({
          data: {
            tenant_id: tenantId,
            site_id: siteId,
            code,
            name: code,
            type,
          },
        })
      ).id;
    binId = await location('REL-BIN', 'bin');
    toteA = await location('REL-TOTE-A', 'staging_tote');
    toteB = await location('REL-TOTE-B', 'staging_tote');
  });

  // No tenant cleanup: picked stock leaves immutable ledger rows that point at the reservations.
  afterAll(async () => {
    await teardownTestApp(app, basePrisma);
  });

  // Each scenario starts with both totes free.
  beforeEach(async () => {
    await prisma.workshopOrder.updateMany({
      where: { tenant_id: tenantId },
      data: { staging_location_id: null },
    });
  });

  const post = (url: string, body: object = {}) =>
    request(app.getHttpServer())
      .post(`/api/workshop/orders/${url}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send(body);

  async function createOrder(lineCount = 1) {
    const stamp = `${Date.now()}-${(sequence += 1)}`;
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: `REL-${stamp}`,
        status: 'INTAKE',
        customer_id: customerId,
        vehicle_id: await createWorkshopVehicle(prisma, customerId),
      },
    });
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: order.id,
        title: 'Brakes',
      },
    });
    const lines: Array<{ id: string; itemId: string }> = [];
    for (let index = 0; index < lineCount; index += 1) {
      const item = await prisma.catalogItem.create({
        data: {
          tenant_id: tenantId,
          sku: `REL-SKU-${stamp}-${index}`,
          name: 'Brake pad',
          cost_price: 10,
          retail_price: 20,
        },
      });
      const line = await prisma.workshopTaskLineItem.create({
        data: {
          tenant_id: tenantId,
          workshop_task_id: task.id,
          type: 'PART',
          part_execution_status: 'PENDING_PICK',
          item_no: item.sku,
          description: item.name,
          quantity: 1,
          unit_price: 20,
          catalog_item_id: item.id,
        },
      });
      await prisma.inventoryStock.create({
        data: {
          tenant_id: tenantId,
          catalog_item_id: item.id,
          site_id: siteId,
          location_id: binId,
          quantity_on_hand: 5,
        },
      });
      lines.push({ id: line.id, itemId: item.id });
    }
    return { orderId: order.id, taskId: task.id, lines };
  }

  type Order = Awaited<ReturnType<typeof createOrder>>;

  const pick = (order: Order, toteId: string) =>
    post(`${order.orderId}/pick-parts`, {
      destinationLocationId: toteId,
      items: order.lines.map((line) => ({
        workshopTaskLineItemId: line.id,
        quantity: 1,
      })),
    });

  const lineAction = (
    order: Order,
    action: 'issue' | 'undo-issue' | 'return-staged',
    body: object = {},
    index = 0,
  ) =>
    post(
      `${order.orderId}/tasks/${order.taskId}/line-items/${order.lines[index].id}/${action}`,
      body,
    );

  const toteOf = async (order: Order) =>
    (
      await prisma.workshopOrder.findFirstOrThrow({
        where: { id: order.orderId, tenant_id: tenantId },
        select: { staging_location_id: true },
      })
    ).staging_location_id;

  const stockIn = async (order: Order, locationId: string) =>
    (
      await prisma.inventoryStock.findFirst({
        where: {
          tenant_id: tenantId,
          catalog_item_id: order.lines[0].itemId,
          location_id: locationId,
        },
      })
    )?.quantity_on_hand.toNumber() ?? 0;

  it('frees the tote once all parts are issued, so another order can use it', async () => {
    const first = await createOrder();
    const second = await createOrder();
    await pick(first, toteA).expect(201);
    await pick(second, toteB).expect(201);
    const third = await createOrder();
    await pick(third, toteA).expect(409);

    await lineAction(first, 'issue').expect(200);

    expect(await toteOf(first)).toBeNull();
    await pick(third, toteA).expect(201);
  });

  it('keeps the tote occupied while a part is still staged in it', async () => {
    const first = await createOrder(2);
    await pick(first, toteA).expect(201);

    await lineAction(first, 'issue').expect(200);

    expect(await toteOf(first)).toBe(toteA);
    const other = await createOrder();
    const refused = await pick(other, toteA).expect(409);
    expect(refused.body.code).toBe('STAGING_TOTE_OCCUPIED');
    await lineAction(
      first,
      'return-staged',
      {
        returnLocationId: binId,
        stillNeeded: false,
      },
      1,
    ).expect(200);
    expect(await toteOf(first)).toBeNull();
  });

  it('undoes an issue into a free tote when another order uses the old one, never mixing parts', async () => {
    const first = await createOrder();
    await pick(first, toteA).expect(201);
    await lineAction(first, 'issue').expect(200);
    const other = await createOrder();
    await pick(other, toteA).expect(201);

    await lineAction(first, 'undo-issue').expect(200);

    expect(await toteOf(first)).toBe(toteB);
    expect(await stockIn(first, toteB)).toBe(1);
    expect(await stockIn(first, toteA)).toBe(0);
    expect(await stockIn(other, toteA)).toBe(1);
    await lineAction(first, 'return-staged', {
      returnLocationId: binId,
      stillNeeded: false,
    }).expect(200);
    expect(await stockIn(first, binId)).toBe(5);
    expect(await toteOf(first)).toBeNull();
  });

  it('takes the old tote back on undo while it is still free', async () => {
    const first = await createOrder();
    await pick(first, toteB).expect(201);
    await lineAction(first, 'issue').expect(200);

    await lineAction(first, 'undo-issue').expect(200);

    expect(await toteOf(first)).toBe(toteB);
    expect(await stockIn(first, toteB)).toBe(1);
  });

  it('refuses the undo and books nothing while no tote is free', async () => {
    const first = await createOrder();
    await pick(first, toteA).expect(201);
    await lineAction(first, 'issue').expect(200);
    await pick(await createOrder(), toteA).expect(201);
    await pick(await createOrder(), toteB).expect(201);

    const refused = await lineAction(first, 'undo-issue').expect(409);

    expect(refused.body.code).toBe('STAGING_TOTE_NONE_FREE');
    expect(await toteOf(first)).toBeNull();
    expect(await stockIn(first, toteA)).toBe(0);
  });

  it('releases only the orders that hold an empty tote when the migration runs', async () => {
    const empty = await createOrder();
    const filled = await createOrder();
    const cancelled = await createOrder();
    await pick(filled, toteB).expect(201);
    const hold = (order: Order, status: 'INTAKE' | 'CANCELLED') =>
      prisma.workshopOrder.updateMany({
        where: { id: order.orderId, tenant_id: tenantId },
        data: { staging_location_id: toteA, status },
      });
    await hold(empty, 'INTAKE');
    await hold(cancelled, 'CANCELLED');

    // Read here, not at load time: the other scenarios also run against the base branch, which has no migration.
    const sql = readFileSync(MIGRATION_PATH, 'utf8').replace(/--.*$/gm, '');
    await basePrisma.$executeRawUnsafe(sql);

    expect(await toteOf(empty)).toBeNull();
    expect(await toteOf(filled)).toBe(toteB);
    expect(await toteOf(cancelled)).toBe(toteA);
  });
});
