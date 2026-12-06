import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  seedAcceptingWorld,
  seedArticle,
  seedPurchaseOrder,
  type AcceptingWorld,
} from './helpers/scanner-accepting-fixtures.js';
import { cleanupTestTenantGraph } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('autoscan article accepting under parallel scans (e2e, AUT-1192)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let world: AcceptingWorld;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    world = await seedAcceptingWorld(app, prisma, 'autoscan-accepting-conc');
    // Open the installation's rate window with one sequential call: the first two parallel requests of a window
    // would otherwise race for opening it and one could be refused with 429.
    await world.call('GetArticleAcceptingContainers', {});
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, world.tenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  const accept = (orderId: string, lineId: string) =>
    world.call('UpdateAcceptedArticleQuantityForLineItem', {
      ArticleAcceptingContainerId: orderId,
      ArticleAcceptingLineItemId: lineId,
      QuantityDifference: '1',
    });

  const twice = (orderId: string, lineId: string) =>
    Promise.all([accept(orderId, lineId), accept(orderId, lineId)]);

  it('5: two parallel identical scans both post, one after the other, and the totals add up', async () => {
    const part = await seedArticle(world, { defaultBin: 'R-12' });
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 5 },
    ]);

    const results = await twice(order.id, order.itemIds[0]);

    expect(results.map((r) => r['StatusCode'])).toEqual(['0', '0']);
    const totals = results
      .map((r) => Number(r['ArticleAcceptingLineItem']['ActualQuantity']))
      .sort();
    expect(totals).toEqual([1, 2]);
    const item = await world
      .tp()
      .purchaseOrderItem.findFirstOrThrow({ where: { id: order.itemIds[0] } });
    expect(Number(item.quantity_received)).toBe(2);
    expect(
      await world
        .tp()
        .scannerReceipt.count({ where: { purchase_order_item_id: item.id } }),
    ).toBe(2);
    const stock = await world.tp().inventoryStock.findFirstOrThrow({
      where: { catalog_item_id: part.id, location_id: world.bins['R-12'] },
    });
    expect(Number(stock.quantity_on_hand)).toBe(2);
  });

  it('5b: two parallel scans for the last unit post one and refuse the other as over-receipt', async () => {
    const part = await seedArticle(world, { defaultBin: 'R-12' });
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 1 },
    ]);

    const results = await twice(order.id, order.itemIds[0]);

    expect(results.map((r) => r['StatusCode']).sort()).toEqual([
      '0',
      expect.stringMatching(/^A2030[12]$/),
    ]);
    const item = await world
      .tp()
      .purchaseOrderItem.findFirstOrThrow({ where: { id: order.itemIds[0] } });
    expect(Number(item.quantity_received)).toBe(1);
  });
});
