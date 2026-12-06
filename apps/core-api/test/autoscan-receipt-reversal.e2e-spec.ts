import { INestApplication } from '@nestjs/common';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  seedAcceptingWorld,
  seedArticle,
  seedPurchaseOrder,
  uniqueSuffix,
  type AcceptingWorld,
} from './helpers/scanner-accepting-fixtures.js';
import {
  cleanupTestTenantGraph,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('autoscan receipt reversal for scanner mis-scans (e2e, AUT-1193)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let world: AcceptingWorld;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    world = await seedAcceptingWorld(app, prisma, 'autoscan-reversal');
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, world.tenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  const accept = (order: { id: string }, lineId: string, difference: string) =>
    world.call('UpdateAcceptedArticleQuantityForLineItem', {
      ArticleAcceptingContainerId: order.id,
      ArticleAcceptingLineItemId: lineId,
      QuantityDifference: difference,
    });

  const stockOf = async (itemId: string, locationId: string) =>
    Number(
      (
        await world.tp().inventoryStock.findFirst({
          where: { catalog_item_id: itemId, location_id: locationId },
        })
      )?.quantity_on_hand ?? 0,
    );

  const lineOf = (lineId: string) =>
    world.tp().purchaseOrderItem.findFirstOrThrow({ where: { id: lineId } });

  const statusOf = async (orderId: string) =>
    (
      await world
        .tp()
        .purchaseOrder.findFirstOrThrow({ where: { id: orderId } })
    ).status;

  /** Pool value of an article: valued quantity times the moving average. */
  const poolOf = async (itemId: string) => {
    const row = await world.tp().inventoryValuation.findFirstOrThrow({
      where: { catalog_item_id: itemId },
    });
    const average = Number(row.average_unit_cost);
    const quantity = Number(row.valued_quantity);
    return { average, quantity, value: average * quantity };
  };

  const ledgerIntact = (itemId: string, locationId: string) =>
    runWithTenantContext(
      world.tenant.tenantId,
      () => app.get(LedgerService).verifyLedgerIntegrity(itemId, locationId),
      {
        userId: world.tenant.firebaseUid,
        email: world.tenant.email,
        activeSiteId: world.siteId,
      },
    );

  /** An article with a first receipt of 2 units at 15, so the next 3 units at 10 lead to an average of 12. */
  const seedPool = async () => {
    const part = await seedArticle(world, { defaultBin: 'R-12' });
    const first = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 2, unitCost: 15 },
    ]);
    expect((await accept(first, first.itemIds[0], '2'))['StatusCode']).toBe(
      '0',
    );
    return part;
  };

  it('1: 3 units scanned at 10 with an average of 12, 1 reversed: stock -1, stock value -10', async () => {
    const part = await seedPool();
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 5, unitCost: 10 },
    ]);
    const lineId = order.itemIds[0];
    expect((await accept(order, lineId, '3'))['StatusCode']).toBe('0');
    const before = await poolOf(part.id);
    expect(before.average).toBe(12);
    expect(before.value).toBe(60);

    const result = await accept(order, lineId, '-1');

    expect(result['StatusCode']).toBe('0');
    expect(result['ArticleAcceptingLineItem']['ActualQuantity']).toBe('2.000');
    expect(await stockOf(part.id, world.bins['R-12'])).toBe(4);
    expect(Number((await lineOf(lineId)).quantity_received)).toBe(2);
    const after = await poolOf(part.id);
    expect(after.quantity).toBe(4);
    expect(after.value - before.value).toBe(-10);
    const receipt = await world.tp().scannerReceipt.findFirstOrThrow({
      where: { purchase_order_item_id: lineId },
    });
    const reversals = await world.tp().scannerReceiptReversal.findMany({
      where: { scanner_receipt_id: receipt.id },
    });
    expect(reversals).toHaveLength(1);
    expect(reversals[0].quantity.toString()).toBe('1');
    const ledgerRow = await world.tp().inventoryTransaction.findFirstOrThrow({
      where: { id: reversals[0].ledger_transaction_id },
    });
    expect(ledgerRow.type).toBe('PURCHASE_RECEIPT');
    expect(ledgerRow.quantity.toString()).toBe('-1');
    expect(ledgerRow.cost_basis?.toString()).toBe('10');
    expect(await ledgerIntact(part.id, world.bins['R-12'])).toBe(true);
  });

  it('2: 2 units already invoiced on the line are excluded from the cap', async () => {
    const part = await seedArticle(world, { defaultBin: 'R-12' });
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 5, unitCost: 10 },
    ]);
    const lineId = order.itemIds[0];
    await accept(order, lineId, '3');
    await world.tp().purchaseOrderItem.update({
      where: { id: lineId },
      data: { quantity_invoiced: 2 },
    });

    const tooMuch = await accept(order, lineId, '-2');
    expect(tooMuch['StatusCode']).toBe('A20305');
    expect(Number((await lineOf(lineId)).quantity_received)).toBe(3);
    expect(await stockOf(part.id, world.bins['R-12'])).toBe(3);

    const withinCap = await accept(order, lineId, '-1');
    expect(withinCap['StatusCode']).toBe('0');
    expect(Number((await lineOf(lineId)).quantity_received)).toBe(2);
    expect(await ledgerIntact(part.id, world.bins['R-12'])).toBe(true);
  });

  it('3: a bin holding less free stock than requested is a type-2 error and nothing changes', async () => {
    const part = await seedArticle(world, { defaultBin: 'R-12' });
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 5, unitCost: 10 },
    ]);
    const lineId = order.itemIds[0];
    await accept(order, lineId, '3');
    await world.tp().inventoryStock.updateMany({
      where: { catalog_item_id: part.id, location_id: world.bins['R-12'] },
      data: { quantity_reserved: 2 },
    });
    const writesBefore = await world.tp().scannerReceiptReversal.count();

    const result = await accept(order, lineId, '-2');

    expect(result['StatusCode']).toBe('A20305');
    expect(await stockOf(part.id, world.bins['R-12'])).toBe(3);
    expect(Number((await lineOf(lineId)).quantity_received)).toBe(3);
    expect(await world.tp().scannerReceiptReversal.count()).toBe(writesBefore);
    expect(
      await world.tp().inventoryTransaction.count({
        where: { item_id: part.id, quantity: { lt: 0 } },
      }),
    ).toBe(0);
  });

  it('4: a COMPLETED order reversed to nothing received is SENT, a partial reversal makes it PARTIAL', async () => {
    const part = await seedArticle(world, { defaultBin: 'R-12' });
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 2, unitCost: 10 },
    ]);
    const lineId = order.itemIds[0];
    await accept(order, lineId, '2');
    expect(await statusOf(order.id)).toBe('COMPLETED');

    expect((await accept(order, lineId, '-1'))['StatusCode']).toBe('0');
    expect(await statusOf(order.id)).toBe('PARTIAL');

    expect((await accept(order, lineId, '-1'))['StatusCode']).toBe('0');
    expect(await statusOf(order.id)).toBe('SENT');
    expect(Number((await lineOf(lineId)).quantity_received)).toBe(0);
    expect(await stockOf(part.id, world.bins['R-12'])).toBe(0);

    // The order is receivable again.
    expect((await accept(order, lineId, '2'))['StatusCode']).toBe('0');
    expect(await statusOf(order.id)).toBe('COMPLETED');
  });

  it('5: a reserved line reversed undoes the job-tote staging', async () => {
    const part = await seedArticle(world, { defaultBin: 'R-12' });
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 2, unitCost: 10 },
    ]);
    const tp = world.tp();
    const tote = await tp.storageLocation.create({
      data: {
        tenant_id: world.tenant.tenantId,
        site_id: world.siteId,
        code: `TOTE-${uniqueSuffix()}`,
        name: 'Job tote',
        type: 'staging_tote',
      },
    });
    const vehicle = await tp.vehicle.create({
      data: {
        tenant_id: world.tenant.tenantId,
        make: 'Toyota',
        model: 'Corolla',
        year: 2020,
      },
    });
    const workshopOrder = await tp.workshopOrder.create({
      data: {
        tenant_id: world.tenant.tenantId,
        order_number: `WO-AS2B-${uniqueSuffix()}`,
        site_id: world.siteId,
        vehicle_id: vehicle.id,
        staging_location_id: tote.id,
        status: 'IN_PROGRESS',
        odometer: 1000,
        fuel_level: 50,
      },
    });
    const task = await tp.workshopTask.create({
      data: {
        tenant_id: world.tenant.tenantId,
        workshop_order_id: workshopOrder.id,
        title: 'Brakes',
      },
    });
    const taskLine = await tp.workshopTaskLineItem.create({
      data: {
        tenant_id: world.tenant.tenantId,
        workshop_task_id: task.id,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        item_no: part.sku,
        description: 'Brake pad',
        quantity: 2,
        unit_price: 20,
        catalog_item_id: part.id,
      },
    });
    const reservation = await tp.partsReservation.create({
      data: {
        tenant_id: world.tenant.tenantId,
        workshop_task_line_item_id: taskLine.id,
        quantity: 2,
        kind: 'REQUISITION',
        status: 'ORDERED',
        purchase_order_item_id: order.itemIds[0],
      },
    });
    await accept(order, order.itemIds[0], '2');
    const staged = await tp.partsReservation.findFirstOrThrow({
      where: { id: reservation.id },
    });
    expect(staged.status).toBe('STAGED');
    expect(await stockOf(part.id, tote.id)).toBe(2);

    const result = await accept(order, order.itemIds[0], '-1');

    expect(result['StatusCode']).toBe('0');
    expect(await stockOf(part.id, tote.id)).toBe(1);
    const undone = await tp.partsReservation.findFirstOrThrow({
      where: { id: reservation.id },
    });
    expect(Number(undone.quantity_received)).toBe(1);
    expect(Number(undone.quantity_staged)).toBe(1);
    expect(undone.status).toBe('ORDERED');

    await accept(order, order.itemIds[0], '-1');
    const empty = await tp.partsReservation.findFirstOrThrow({
      where: { id: reservation.id },
    });
    expect(Number(empty.quantity_received)).toBe(0);
    expect(Number(empty.quantity_staged)).toBe(0);
    expect(empty.tote_cost_basis).toBeNull();
    expect(await stockOf(part.id, tote.id)).toBe(0);
    expect(await ledgerIntact(part.id, tote.id)).toBe(true);
  });

  it('6: two partial reversals are both recorded against the same scanner receipt', async () => {
    const part = await seedArticle(world, { defaultBin: 'R-12' });
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 5, unitCost: 10 },
    ]);
    const lineId = order.itemIds[0];
    await accept(order, lineId, '3');

    expect((await accept(order, lineId, '-1'))['StatusCode']).toBe('0');
    expect((await accept(order, lineId, '-1'))['StatusCode']).toBe('0');

    const receipt = await world.tp().scannerReceipt.findFirstOrThrow({
      where: { purchase_order_item_id: lineId },
    });
    const reversals = await world.tp().scannerReceiptReversal.findMany({
      where: { scanner_receipt_id: receipt.id },
    });
    expect(reversals).toHaveLength(2);
    expect(new Set(reversals.map((r) => r.ledger_transaction_id)).size).toBe(2);
    expect(Number((await lineOf(lineId)).quantity_received)).toBe(1);
    expect(await stockOf(part.id, world.bins['R-12'])).toBe(1);

    const over = await accept(order, lineId, '-2');
    expect(over['StatusCode']).toBe('A20305');
  });

  it('6b: the newest scanner receipts are consumed first', async () => {
    const part = await seedArticle(world, { defaultBin: 'R-12' });
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 5, unitCost: 10 },
    ]);
    const lineId = order.itemIds[0];
    await accept(order, lineId, '2');
    await accept(order, lineId, '1');

    expect((await accept(order, lineId, '-2'))['StatusCode']).toBe('0');

    const receipts = await world.tp().scannerReceipt.findMany({
      where: { purchase_order_item_id: lineId },
      orderBy: { created_at: 'asc' },
      include: { reversals: true },
    });
    expect(receipts.map((r) => r.reversals.length)).toEqual([1, 1]);
    expect(receipts[1].reversals[0].quantity.toString()).toBe('1');
    expect(receipts[0].reversals[0].quantity.toString()).toBe('1');
  });

  it('7: a line received only in the web app has cap 0 on the scanner', async () => {
    const part = await seedArticle(world, { defaultBin: 'R-12' });
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 5, received: 3, unitCost: 10 },
    ]);

    const result = await accept(order, order.itemIds[0], '-1');

    expect(result['StatusCode']).toBe('A20305');
    expect(Number((await lineOf(order.itemIds[0])).quantity_received)).toBe(3);
  });
});
