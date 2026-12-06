import { INestApplication } from '@nestjs/common';
import { AtpService } from '../src/inventory/atp.service.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  asList,
  seedAcceptingWorld,
  seedArticle,
  seedPurchaseOrder,
  type AcceptingWorld,
} from './helpers/scanner-accepting-fixtures.js';
import {
  callSoapOperation,
  linkScannerUser,
  mapScannerStorage,
  seedScannerIntegration,
} from './helpers/scanner-fixtures.js';
import {
  cleanupTestTenantGraph,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** Type-4 not found (line or container). */
const NOT_FOUND = 'A40401';
const MODULES = ['ARTICLE_ACCEPTING', 'ARTICLE_STORING'];

describe('autoscan opt-in receiving bin and put-away (e2e, AUT-1194)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let world: AcceptingWorld;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    world = await seedAcceptingWorld(app, prisma, 'autoscan-putaway', {
      modules: MODULES,
      receivingBin: true,
    });
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, world.tenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  const accept = (
    w: AcceptingWorld,
    order: { id: string },
    lineId: string,
    difference: string,
  ) =>
    w.call('UpdateAcceptedArticleQuantityForLineItem', {
      ArticleAcceptingContainerId: order.id,
      ArticleAcceptingLineItemId: lineId,
      QuantityDifference: difference,
    });

  const putawayLine = (itemId: string) =>
    world.tp().putawayLine.findFirst({
      where: { purchase_order_item_id: itemId },
    });

  const putAway = (
    orderId: string,
    lineId: string,
    storageCode: string,
    quantity: string,
  ) =>
    world.call('PutArticleIntoStorageForLineItem', {
      ArticleStoringContainerId: orderId,
      LineItemId: lineId,
      StorageCode: storageCode,
      Quantity: quantity,
    });

  const stockAt = async (itemId: string, locationId: string) =>
    Number(
      (
        await world.tp().inventoryStock.findFirst({
          where: { catalog_item_id: itemId, location_id: locationId },
        })
      )?.quantity_on_hand ?? 0,
    );

  const containersOf = async (w: AcceptingWorld = world) => {
    const result = await w.call('GetArticleStoringContainers', {});
    expect(result['StatusCode']).toBe('0');
    return asList<Record<string, any>>(
      result['ArticleStoringContainers']?.['ArticleStoringContainer'],
    );
  };

  const linesOf = (container: Record<string, any>) =>
    asList<Record<string, any>>(
      container['ArticleStoringLineItems']?.['ArticleStoringLineItem'],
    );

  const ledgerIntegrity = (itemId: string, binId: string) =>
    runWithTenantContext(
      world.tenant.tenantId,
      () => app.get(LedgerService).verifyLedgerIntegrity(itemId, binId),
      {
        userId: world.tenant.firebaseUid,
        email: world.tenant.email,
        activeSiteId: world.siteId,
      },
    );

  /** A purchase order of 6 with 4 accepted into the receiving bin. */
  const receivedFour = async () => {
    const part = await seedArticle(world, { defaultBin: 'R-12' });
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 6 },
    ]);
    const accepted = await accept(world, order, order.itemIds[0], '4');
    expect(accepted['StatusCode']).toBe('0');
    return { part, order, lineId: order.itemIds[0] };
  };

  it('1: accepting 4 units books them on WE and opens a put-away line', async () => {
    const { part, order, lineId } = await receivedFour();

    expect(await stockAt(part.id, world.bins['WE'])).toBe(4);
    expect(await stockAt(part.id, world.bins['R-12'])).toBe(0);
    const line = await putawayLine(lineId);
    expect(line).toMatchObject({
      status: 'OPEN',
      site_id: world.siteId,
      catalog_item_id: part.id,
      receiving_bin_id: world.bins['WE'],
    });
    expect(line?.quantity_received.toString()).toBe('4');
    expect(line?.quantity_stored.toString()).toBe('0');
    const receipt = await world.tp().scannerReceipt.findFirstOrThrow({
      where: { purchase_order_item_id: lineId },
    });
    expect(receipt.target_location_id).toBe(world.bins['WE']);

    const container = (await containersOf()).find(
      (c) => c['Id'] === order.id,
    ) as Record<string, any>;
    const [item] = linesOf(container);
    expect(item['Id']).toBe(line?.id);
    expect(item['TargetQuantity']).toBe('4.000');
    expect(item['ActualQuantity']).toBe('0.000');
    // The default bin is the suggestion, in the line and in the article's target codes.
    expect(item['StoragesToPut']['LineItemStorageInfo']['Code']).toBe('R-12');
    expect(item['Article']['TargetStorageCodes']['string']).toBe('R-12');
    expect(await ledgerIntegrity(part.id, world.bins['WE'])).toBe(true);
  });

  it('2: storing 3 to R-12 leaves 1 on WE and 3 on R-12, the line stays open', async () => {
    const { part, order, lineId } = await receivedFour();
    const line = await putawayLine(lineId);

    const result = await putAway(order.id, line!.id, 'R-12', '3');

    expect(result['StatusCode']).toBe('0');
    expect(result['LineItem']['ActualQuantity']).toBe('3.000');
    expect(result['LineItem']['TargetQuantity']).toBe('4.000');
    expect(await stockAt(part.id, world.bins['WE'])).toBe(1);
    expect(await stockAt(part.id, world.bins['R-12'])).toBe(3);
    const after = await putawayLine(lineId);
    expect(after?.status).toBe('OPEN');
    expect(after?.quantity_stored.toString()).toBe('3');
    const write = await world.tp().scannerWrite.findFirstOrThrow({
      where: { putaway_line_id: line!.id },
    });
    expect(write.operation).toBe('PutArticleIntoStorageForLineItem');
    expect(write.source_location_id).toBe(world.bins['WE']);
    expect(write.target_location_id).toBe(world.bins['R-12']);
    expect(await ledgerIntegrity(part.id, world.bins['WE'])).toBe(true);
    expect(await ledgerIntegrity(part.id, world.bins['R-12'])).toBe(true);

    const rest = await putAway(order.id, line!.id, 'R-12', '1');
    expect(rest['StatusCode']).toBe('0');
    expect((await putawayLine(lineId))?.status).toBe('DONE');
    expect(
      (await containersOf()).find((c) => c['Id'] === order.id),
    ).toBeUndefined();
  });

  it('3: storing 2 more than is open is a type-2 error and moves nothing', async () => {
    const { part, order, lineId } = await receivedFour();
    const line = await putawayLine(lineId);
    expect((await putAway(order.id, line!.id, 'R-12', '3'))['StatusCode']).toBe(
      '0',
    );

    const over = await putAway(order.id, line!.id, 'R-12', '3');

    expect(over['StatusCode']).toBe('A20402');
    expect(await stockAt(part.id, world.bins['WE'])).toBe(1);
    expect(await stockAt(part.id, world.bins['R-12'])).toBe(3);
    expect((await putawayLine(lineId))?.quantity_stored.toString()).toBe('3');
    const invalid = await putAway(order.id, line!.id, 'R-12', 'abc');
    expect(invalid['StatusCode']).toBe('A10402');
  });

  it('4: PutArticlesIntoStorages with one invalid line stores nothing', async () => {
    const first = await receivedFour();
    const second = await receivedFour();
    const firstLine = await putawayLine(first.lineId);
    const secondLine = await putawayLine(second.lineId);
    const item = (lineId: string, code: string, quantity: string) =>
      `<PutArticleIntoStorageItem><ArticleStoringLineItemId>${lineId}</ArticleStoringLineItemId><StorageCode>${code}</StorageCode><Quantity>${quantity}</Quantity></PutArticleIntoStorageItem>`;

    const refused = await world.call('PutArticlesIntoStorages', {
      PutArticleIntoStorageItems:
        item(firstLine!.id, 'R-12', '2') + item(secondLine!.id, 'R-12', '9'),
    });

    expect(refused['StatusCode']).toBe('A20402');
    expect(await stockAt(first.part.id, world.bins['R-12'])).toBe(0);
    expect(await stockAt(second.part.id, world.bins['R-12'])).toBe(0);
    expect((await putawayLine(first.lineId))?.quantity_stored.toString()).toBe(
      '0',
    );
    expect(
      await world.tp().scannerWrite.count({
        where: { putaway_line_id: { in: [firstLine!.id, secondLine!.id] } },
      }),
    ).toBe(0);

    const stored = await world.call('PutArticlesIntoStorages', {
      PutArticleIntoStorageItems:
        item(firstLine!.id, 'R-12', '2') + item(secondLine!.id, 'R-13', '4'),
    });

    expect(stored['StatusCode']).toBe('0');
    expect(await stockAt(first.part.id, world.bins['R-12'])).toBe(2);
    expect(await stockAt(second.part.id, world.bins['R-13'])).toBe(4);
    // Total and status show on the next read; the fully stored line is gone.
    const containers = await containersOf();
    const open = containers.find((c) => c['Id'] === first.order.id);
    expect(linesOf(open as Record<string, any>)[0]['ActualQuantity']).toBe(
      '2.000',
    );
    expect(containers.find((c) => c['Id'] === second.order.id)).toBeUndefined();
  });

  it('5: a site without receiving bin books to the default bin and creates no put-away line', async () => {
    const plain = await seedAcceptingWorld(
      app,
      prisma,
      'autoscan-putaway-off',
      {
        modules: MODULES,
      },
    );
    try {
      const part = await seedArticle(plain, { defaultBin: 'R-12' });
      const order = await seedPurchaseOrder(plain, [
        { itemId: part.id, quantity: 3 },
      ]);

      const result = await accept(plain, order, order.itemIds[0], '2');

      expect(result['StatusCode']).toBe('0');
      const stock = await plain.tp().inventoryStock.findFirstOrThrow({
        where: { catalog_item_id: part.id },
      });
      expect(stock.location_id).toBe(plain.bins['R-12']);
      expect(await plain.tp().putawayLine.count()).toBe(0);
      expect(await containersOf(plain)).toEqual([]);
    } finally {
      await cleanupTestTenantGraph(prisma, plain.tenant.tenantId);
    }
  });

  it('6: a part on WE is available for sale, unlike a staging tote', async () => {
    const { part } = await receivedFour();
    const stock = await world.tp().inventoryStock.findFirstOrThrow({
      where: { catalog_item_id: part.id, location_id: world.bins['WE'] },
    });

    await runWithTenantContext(
      world.tenant.tenantId,
      () =>
        app.get(AtpService).reserveOnHand({
          stockId: stock.id,
          quantity: 1,
          siteId: world.siteId,
        }),
      {
        userId: world.tenant.firebaseUid,
        email: world.tenant.email,
        activeSiteId: world.siteId,
      },
    );

    const reserved = await world.tp().inventoryStock.findFirstOrThrow({
      where: { id: stock.id },
    });
    expect(reserved.quantity_reserved.toString()).toBe('1');
  });

  it('7: a receipt reversal is capped at what is not yet stored', async () => {
    const { part, order, lineId } = await receivedFour();
    const line = await putawayLine(lineId);
    expect((await putAway(order.id, line!.id, 'R-12', '3'))['StatusCode']).toBe(
      '0',
    );

    const tooMuch = await accept(world, order, lineId, '-2');
    expect(tooMuch['StatusCode']).toBe('A20305');
    expect(await stockAt(part.id, world.bins['WE'])).toBe(1);

    const ok = await accept(world, order, lineId, '-1');
    expect(ok['StatusCode']).toBe('0');
    expect(await stockAt(part.id, world.bins['WE'])).toBe(0);
    const after = await putawayLine(lineId);
    expect(after?.quantity_received.toString()).toBe('3');
    expect(after?.quantity_stored.toString()).toBe('3');
    expect(after?.status).toBe('DONE');
    expect(await ledgerIntegrity(part.id, world.bins['WE'])).toBe(true);
  });

  it('8: module storing off is a type-3 error, a user without the permissions is refused', async () => {
    const off = await seedScannerIntegration(prisma, world.tenant, {
      modules: ['ARTICLE_ACCEPTING'],
      name: 'AS-2c off',
    });
    await mapScannerStorage(prisma, world.tenant, off, {
      storageCode: 'PARTS',
      siteId: world.siteId,
    });
    const offUser = await linkScannerUser(prisma, world.tenant, off, {
      role: 'SALES',
      siteId: world.siteId,
    });
    for (const operation of [
      'GetArticleStoringContainers',
      'PutArticleIntoStorageForLineItem',
      'PutArticlesIntoStorages',
    ]) {
      const disabled = await callSoapOperation(app, off, operation, {
        UserId: offUser,
        StorageLocation: 'PARTS',
      });
      expect(disabled['StatusCode']).toBe('A30903');
    }

    const tech = await seedAcceptingWorld(
      app,
      prisma,
      'autoscan-putaway-tech',
      {
        role: 'TECH',
        modules: MODULES,
        receivingBin: true,
      },
    );
    try {
      const read = await tech.call('GetArticleStoringContainers', {});
      expect(read['StatusCode']).toBe('A30904');
      const write = await tech.call('PutArticleIntoStorageForLineItem', {
        LineItemId: 'none',
        StorageCode: 'R-12',
        Quantity: '1',
      });
      expect(write['StatusCode']).toBe('A30904');
      const batch = await tech.call('PutArticlesIntoStorages', {});
      expect(batch['StatusCode']).toBe('A30904');
    } finally {
      await cleanupTestTenantGraph(prisma, tech.tenant.tenantId);
    }
  });

  it('9: an unknown line and a line named under the wrong container are not found', async () => {
    const { order, lineId } = await receivedFour();
    const line = await putawayLine(lineId);

    const missing = await putAway(order.id, 'does-not-exist', 'R-12', '1');
    const wrongOrder = await putAway(
      '00000000-0000-4000-8000-000000000000',
      line!.id,
      'R-12',
      '1',
    );

    expect(missing['StatusCode']).toBe(NOT_FOUND);
    expect(wrongOrder['StatusCode']).toBe(NOT_FOUND);
  });
});
