import { INestApplication } from '@nestjs/common';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  asList,
  seedAcceptingWorld,
  seedArticle,
  seedPurchaseOrder,
  seedReservedLine,
  uniqueSuffix,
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

const MINUTE = 60_000;

describe('autoscan article accepting on purchase orders (e2e, AUT-1192)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let world: AcceptingWorld;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    world = await seedAcceptingWorld(app, prisma, 'autoscan-accepting');
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, world.tenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  const lineOf = (result: Record<string, any>) =>
    result['ArticleAcceptingLineItem'] as Record<string, any>;

  const accept = (order: { id: string }, lineId: string, difference: string) =>
    world.call('UpdateAcceptedArticleQuantityForLineItem', {
      ArticleAcceptingContainerId: order.id,
      ArticleAcceptingLineItemId: lineId,
      QuantityDifference: difference,
    });

  const stockAt = async (itemId: string, locationId: string) =>
    Number(
      (
        await world.tp().inventoryStock.findFirst({
          where: { catalog_item_id: itemId, location_id: locationId },
        })
      )?.quantity_on_hand ?? 0,
    );

  const receivedOf = async (itemId: string) =>
    Number(
      (
        await world
          .tp()
          .purchaseOrderItem.findFirstOrThrow({ where: { id: itemId } })
      ).quantity_received,
    );

  it('1: 2 units of a line with default bin R-12 land on R-12, one ScannerReceipt, totals returned', async () => {
    const part = await seedArticle(world, { defaultBin: 'R-12' });
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 5 },
    ]);

    const result = await accept(order, order.itemIds[0], '2');

    expect(result['StatusCode']).toBe('0');
    expect(lineOf(result)['ActualQuantity']).toBe('2.000');
    expect(lineOf(result)['TargetQuantity']).toBe('5.000');
    expect(lineOf(result)['HasTargetQuantity']).toBe('true');
    expect(result['AcceptingRecords']['AcceptingRecord']).toEqual({
      LineItemId: order.itemIds[0],
      Quantity: '2.000',
    });
    expect(await stockAt(part.id, world.bins['R-12'])).toBe(2);
    expect(await receivedOf(order.itemIds[0])).toBe(2);
    const receipts = await world.tp().scannerReceipt.findMany({
      where: { purchase_order_item_id: order.itemIds[0] },
    });
    expect(receipts).toHaveLength(1);
    expect(receipts[0].quantity.toString()).toBe('2');
    expect(receipts[0].target_location_id).toBe(world.bins['R-12']);
    expect(receipts[0].unit_cost?.toString()).toBe('4.5');
    expect(receipts[0].user_id).toBe(
      (
        await world.tp().scannerUserLink.findFirstOrThrow({
          where: { scanner_user_id: world.userId },
        })
      ).user_id,
    );
    expect(receipts[0].scanner_installation_id).toBe(
      world.scanner.installationRowId,
    );
    const ledgerRow = await world.tp().inventoryTransaction.findFirstOrThrow({
      where: { id: receipts[0].ledger_transaction_id },
    });
    expect(ledgerRow.item_id).toBe(part.id);
    expect(ledgerRow.type).toBe('PURCHASE_RECEIPT');
    expect(ledgerRow.quantity.toString()).toBe('2');
    expect(
      await runWithTenantContext(
        world.tenant.tenantId,
        () =>
          app
            .get(LedgerService)
            .verifyLedgerIntegrity(part.id, world.bins['R-12']),
        {
          userId: world.tenant.firebaseUid,
          email: world.tenant.email,
          activeSiteId: world.siteId,
        },
      ),
    ).toBe(true);
  });

  it("2: an article without default bin lands in the Allgemeiner Lagerplatz of the order's site", async () => {
    const part = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 3 },
    ]);

    const result = await accept(order, order.itemIds[0], '1');

    expect(result['StatusCode']).toBe('0');
    const stock = await world.tp().inventoryStock.findFirstOrThrow({
      where: { catalog_item_id: part.id },
      include: { location: true },
    });
    expect(stock.location.name).toBe('Allgemeiner Lagerplatz');
    expect(stock.site_id).toBe(world.siteId);
    expect(stock.location.site_id).toBe(world.siteId);
    expect(Number(stock.quantity_on_hand)).toBe(1);
  });

  it('2c: removing the installation keeps its ScannerReceipt rows', async () => {
    const own = await seedAcceptingWorld(
      app,
      prisma,
      'autoscan-accepting-swap',
    );
    try {
      const part = await seedArticle(own);
      const order = await seedPurchaseOrder(own, [
        { itemId: part.id, quantity: 2 },
      ]);
      await own.call('UpdateAcceptedArticleQuantityForLineItem', {
        ArticleAcceptingContainerId: order.id,
        ArticleAcceptingLineItemId: order.itemIds[0],
        QuantityDifference: '1',
      });
      await own.tp().scannerWrite.deleteMany({});
      await own.tp().scannerStorageMapping.deleteMany({});
      await own.tp().scannerRequestLog.deleteMany({});
      await own.tp().scannerInstallation.delete({
        where: { id: own.scanner.installationRowId },
      });

      const kept = await own.tp().scannerReceipt.findMany({
        where: { purchase_order_item_id: order.itemIds[0] },
      });
      expect(kept).toHaveLength(1);
      expect(kept[0].scanner_installation_id).toBe(
        own.scanner.installationRowId,
      );
    } finally {
      await cleanupTestTenantGraph(prisma, own.tenant.tenantId);
    }
  });

  /**
   * A site-wide mapping (no warehouse) in a world of its own: `extraWarehouse` adds a second warehouse `WH-B` with
   * bin `B-1`, `looseBin` a bin `LOOSE` under no warehouse. The article's site-wide default bin is `defaultBinOf`.
   */
  const siteWideReceipt = async (
    label: string,
    options: { extraWarehouse?: boolean; looseBin?: boolean },
    defaultBinOf: (bins: Record<string, string>) => string,
  ) => {
    const own = await seedAcceptingWorld(app, prisma, label);
    const tenantId = own.tenant.tenantId;
    if (options.extraWarehouse) {
      const second = await own.tp().storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: own.siteId,
          code: 'WH-B',
          name: 'Warehouse B',
          type: 'warehouse',
        },
      });
      own.bins['B-1'] = (
        await own.tp().storageLocation.create({
          data: {
            tenant_id: tenantId,
            site_id: own.siteId,
            code: 'B-1',
            name: 'B-1',
            type: 'bin',
            parent_id: second.id,
          },
        })
      ).id;
    }
    if (options.looseBin) {
      own.bins['LOOSE'] = (
        await own.tp().storageLocation.create({
          data: {
            tenant_id: tenantId,
            site_id: own.siteId,
            code: 'LOOSE',
            name: 'Loose bin',
            type: 'bin',
          },
        })
      ).id;
    }
    await mapScannerStorage(prisma, own.tenant, own.scanner, {
      storageCode: 'SITE',
      siteId: own.siteId,
    });
    const part = await seedArticle(own);
    const target = defaultBinOf(own.bins);
    await own.tp().catalogItemDefaultLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: own.siteId,
        warehouse_root_id: null,
        catalog_item_id: part.id,
        location_id: target,
      },
    });
    const order = await seedPurchaseOrder(own, [
      { itemId: part.id, quantity: 3 },
    ]);
    const result = await callSoapOperation(
      app,
      own.scanner,
      'UpdateAcceptedArticleQuantityForLineItem',
      {
        UserId: own.userId,
        StorageLocation: 'SITE',
        ArticleAcceptingContainerId: order.id,
        ArticleAcceptingLineItemId: order.itemIds[0],
        QuantityDifference: '2',
      },
    );
    return { own, part, order, target, result };
  };

  const expectBookedOnlyInto = async (
    own: AcceptingWorld,
    part: { id: string },
    order: { itemIds: string[] },
    target: string,
  ) => {
    const stock = await own.tp().inventoryStock.findMany({
      where: { catalog_item_id: part.id },
    });
    expect(
      stock.map((row) => [row.location_id, Number(row.quantity_on_hand)]),
    ).toEqual([[target, 2]]);
    const ledger = await own.tp().inventoryTransaction.findMany({
      where: { item_id: part.id },
    });
    expect(ledger.map((row) => row.location_id)).toEqual([target]);
    const receipts = await own.tp().scannerReceipt.findMany({
      where: { purchase_order_item_id: order.itemIds[0] },
    });
    expect(receipts.map((row) => row.target_location_id)).toEqual([target]);
  };

  it('2d: a site-wide mapping in a site with two warehouses receives into the default bin under the second warehouse (AUT-2433)', async () => {
    const { own, part, order, target, result } = await siteWideReceipt(
      'autoscan-accepting-sitewide',
      { extraWarehouse: true },
      (bins) => bins['B-1'],
    );
    try {
      expect(result['StatusCode']).toBe('0');
      expect(lineOf(result)['ActualQuantity']).toBe('2.000');
      // Stock, ledger and ScannerReceipt land in B-1 only; nothing is booked into Warehouse A.
      await expectBookedOnlyInto(own, part, order, target);
    } finally {
      await cleanupTestTenantGraph(prisma, own.tenant.tenantId);
    }
  });

  it('2e: a site-wide mapping with a default bin under no warehouse keeps the previous receipt (AUT-2433)', async () => {
    const { own, part, order, target, result } = await siteWideReceipt(
      'autoscan-accepting-loose',
      { looseBin: true },
      (bins) => bins['LOOSE'],
    );
    try {
      expect(result['StatusCode']).toBe('0');
      await expectBookedOnlyInto(own, part, order, target);
    } finally {
      await cleanupTestTenantGraph(prisma, own.tenant.tenantId);
    }
  });

  it('2b: the article scan resolves a scanned successor to the ordered line', async () => {
    const successor = await seedArticle(world, { defaultBin: 'R-13' });
    const ordered = await seedArticle(world);
    await world.tp().catalogItem.update({
      where: { id: ordered.id },
      data: { superseded_by_id: successor.id },
    });
    const order = await seedPurchaseOrder(world, [
      { itemId: ordered.id, quantity: 2 },
    ]);

    const result = await world.call('UpdateAcceptedArticleQuantity', {
      ArticleAcceptingContainerNumber: order.number,
      ArticleNumber: successor.sku,
      QuantityDifference: '1',
    });

    expect(result['StatusCode']).toBe('0');
    expect(result['LineItem']['Id']).toBe(order.itemIds[0]);
    expect(result['LineItem']['ActualQuantity']).toBe('1.000');
    expect(await receivedOf(order.itemIds[0])).toBe(1);
    // The ordered article is received (its own default bin, here none: the Allgemeiner Lagerplatz).
    expect(
      (
        await world.tp().inventoryStock.findFirstOrThrow({
          where: { catalog_item_id: ordered.id },
        })
      ).quantity_on_hand.toString(),
    ).toBe('1');
  });

  it('3: a line reserved for a workshop order goes to the job tote and the notice says so', async () => {
    const part = await seedArticle(world, { defaultBin: 'R-12' });
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 2 },
    ]);
    const { tote, reservation, workshopNumber } = await seedReservedLine(
      world,
      {
        partId: part.id,
        sku: part.sku,
        orderItemId: order.itemIds[0],
        quantity: 2,
      },
    );

    const container = await world.call('InitArticleAcceptingContainer', {
      Id: order.id,
    });
    const notice =
      container['ArticleAcceptingContainer']['Notices']['DocumentNotice'];
    expect(notice['Priority']).toBe('Info');
    expect(notice['Title']).toContain(workshopNumber);
    expect(notice['Details']).toBe('Geht direkt in die Auftragskiste.');

    const result = await accept(order, order.itemIds[0], '2');

    expect(result['StatusCode']).toBe('0');
    expect(await stockAt(part.id, tote.id)).toBe(2);
    expect(await stockAt(part.id, world.bins['R-12'])).toBe(0);
    const staged = await world
      .tp()
      .partsReservation.findFirstOrThrow({ where: { id: reservation.id } });
    expect(Number(staged.quantity_staged)).toBe(2);
    const receipt = await world.tp().scannerReceipt.findFirstOrThrow({
      where: { purchase_order_item_id: order.itemIds[0] },
    });
    expect(receipt.target_location_id).toBe(tote.id);
  });

  it('4: over-receipt, an unordered article and a negative difference on an untouched line are type-2 refusals that post nothing', async () => {
    const part = await seedArticle(world, { defaultBin: 'R-12' });
    const other = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 3, received: 0 },
    ]);

    const over = await accept(order, order.itemIds[0], '4');
    expect(over['StatusCode']).toBe('A20302');

    const unordered = await world.call('UpdateAcceptedArticleQuantity', {
      ArticleAcceptingContainerId: order.id,
      ArticleNumber: other.sku,
      QuantityDifference: '1',
    });
    expect(unordered['StatusCode']).toBe('A20304');

    const negative = await accept(order, order.itemIds[0], '-1');
    expect(negative['StatusCode']).toBe('A20305');

    const invalid = await accept(order, order.itemIds[0], 'abc');
    expect(invalid['StatusCode']).toBe('A10302');

    expect(await receivedOf(order.itemIds[0])).toBe(0);
    expect(await stockAt(part.id, world.bins['R-12'])).toBe(0);
    expect(
      await world.tp().scannerReceipt.count({
        where: { purchase_order_item_id: order.itemIds[0] },
      }),
    ).toBe(0);
    expect(
      await world.tp().scannerWrite.count({
        where: { purchase_order_item_id: order.itemIds[0] },
      }),
    ).toBe(0);
  });

  it('4b: receiving the last units completes the order, a further scan is a type-2 conflict', async () => {
    const part = await seedArticle(world, { defaultBin: 'R-12' });
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 1 },
    ]);

    expect((await accept(order, order.itemIds[0], '1'))['StatusCode']).toBe(
      '0',
    );
    expect(
      (
        await world
          .tp()
          .purchaseOrder.findFirstOrThrow({ where: { id: order.id } })
      ).status,
    ).toBe('COMPLETED');
    expect((await accept(order, order.itemIds[0], '1'))['StatusCode']).toBe(
      'A20301',
    );
  });

  it('6: the same scan repeated after 2 min posts and the line carries the duplicate hint', async () => {
    const part = await seedArticle(world, { defaultBin: 'R-12' });
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 10 },
    ]);

    const first = await accept(order, order.itemIds[0], '1');
    expect(lineOf(first)['AdditionalInfo']).toBe('');
    await world.tp().scannerWrite.updateMany({
      where: { purchase_order_item_id: order.itemIds[0] },
      data: { committed_at: new Date(Date.now() - 2 * MINUTE) },
    });
    const second = await accept(order, order.itemIds[0], '1');

    expect(second['StatusCode']).toBe('0');
    expect(lineOf(second)['ActualQuantity']).toBe('2.000');
    expect(lineOf(second)['AdditionalInfo']).toBe(
      'Gleiche Buchung vor 2 min erfolgreich. Doppelt erfasst?',
    );
    expect(await receivedOf(order.itemIds[0])).toBe(2);
    const writes = await world.tp().scannerWrite.findMany({
      where: { purchase_order_item_id: order.itemIds[0] },
      orderBy: { committed_at: 'asc' },
    });
    expect(writes.map((w) => w.flagged_duplicate)).toEqual([false, true]);

    // The container's Notices carry the same warning on the next Init.
    const container = await world.call('InitArticleAcceptingContainer', {
      Number: order.number,
    });
    const notice =
      container['ArticleAcceptingContainer']['Notices']['DocumentNotice'];
    expect(notice['Priority']).toBe('Warning');
    expect(notice['Details']).toBe(
      'Gleiche Buchung vor 2 min erfolgreich. Doppelt erfasst?',
    );
  });

  it('6b: two identical scans 5 s apart are not flagged', async () => {
    const part = await seedArticle(world, { defaultBin: 'R-12' });
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 10 },
    ]);

    await accept(order, order.itemIds[0], '1');
    await world.tp().scannerWrite.updateMany({
      where: { purchase_order_item_id: order.itemIds[0] },
      data: { committed_at: new Date(Date.now() - 5_000) },
    });
    const second = await accept(order, order.itemIds[0], '1');

    expect(lineOf(second)['AdditionalInfo']).toBe('');
  });

  it('7: a purchase order of another site or without a site is not listed and a direct call is type 4', async () => {
    const part = await seedArticle(world);
    const legalEntity = await world.tp().legalEntity.findFirstOrThrow();
    const otherSite = await world.tp().site.create({
      data: {
        tenant_id: world.tenant.tenantId,
        legal_entity_id: legalEntity.id,
        code: `OTHER-${uniqueSuffix()}`,
        name: 'Other site',
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
      },
    });
    const foreign = await seedPurchaseOrder(
      world,
      [{ itemId: part.id, quantity: 2 }],
      { siteId: otherSite.id },
    );
    const siteless = await world.tp().purchaseOrder.create({
      data: {
        tenant_id: world.tenant.tenantId,
        site_id: null,
        vendor_id: (
          await world.tp().purchaseOrder.findFirstOrThrow({
            where: { id: foreign.id },
          })
        ).vendor_id,
        status: 'SENT',
        order_number: `PO-NOSITE-${uniqueSuffix()}`,
      },
    });
    const own = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 1 },
    ]);

    const listed = await world.call('GetArticleAcceptingContainers', {});
    const numbers = asList<Record<string, any>>(
      listed['ArticleAcceptingContainers']['ArticleAcceptingContainer'],
    ).map((c) => c['Number']);
    expect(numbers).toContain(own.number);
    expect(numbers).not.toContain(foreign.number);
    expect(numbers).not.toContain(siteless.order_number);

    const direct = await world.call('InitArticleAcceptingContainer', {
      Id: foreign.id,
    });
    expect(direct['StatusCode']).toBe('A40301');
    const write = await accept(foreign, foreign.itemIds[0], '1');
    expect(write['StatusCode']).toBe('A40301');
    expect(await receivedOf(foreign.itemIds[0])).toBe(0);
  });

  it('8: containers list SENT and PARTIAL orders; summaries map New, Edited and Finished', async () => {
    const part = await seedArticle(world);
    const fresh = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 2 },
    ]);
    const partial = await seedPurchaseOrder(
      world,
      [{ itemId: part.id, quantity: 2, received: 1 }],
      { status: 'PARTIAL' },
    );
    const done = await seedPurchaseOrder(
      world,
      [{ itemId: part.id, quantity: 2, received: 2 }],
      { status: 'COMPLETED' },
    );
    const old = await seedPurchaseOrder(
      world,
      [{ itemId: part.id, quantity: 2, received: 2 }],
      { status: 'COMPLETED' },
    );
    await world.tp().purchaseOrder.update({
      where: { id: old.id },
      data: { updatedAt: new Date(Date.now() - 8 * 24 * 60 * MINUTE) },
    });
    const draft = await seedPurchaseOrder(
      world,
      [{ itemId: part.id, quantity: 2 }],
      { status: 'DRAFT' },
    );

    const numbersOf = (
      result: Record<string, any>,
      group: string,
      item: string,
    ) =>
      asList<Record<string, any>>(result[group]?.[item]).map(
        (c) => c['Number'],
      );
    const summary = async (status: string) =>
      numbersOf(
        await world.call('GetArticleAcceptingContainerSummaries', {
          Status: status,
        }),
        'ArticleAcceptingContainerSummaries',
        'ArticleAcceptingContainerSummary',
      );

    const containers = numbersOf(
      await world.call('GetArticleAcceptingContainers', {}),
      'ArticleAcceptingContainers',
      'ArticleAcceptingContainer',
    );
    expect(containers).toEqual(
      expect.arrayContaining([fresh.number, partial.number]),
    );
    expect(containers).not.toContain(done.number);
    expect(containers).not.toContain(draft.number);
    expect(await summary('New')).toContain(fresh.number);
    expect(await summary('New')).not.toContain(partial.number);
    expect(await summary('Edited')).toContain(partial.number);
    const finished = await summary('Finished');
    expect(finished).toContain(done.number);
    expect(finished).not.toContain(old.number);

    const detail = await world.call('GetArticleAcceptingContainerSummaries', {
      Status: 'Edited',
    });
    const entry = asList<Record<string, any>>(
      detail['ArticleAcceptingContainerSummaries'][
        'ArticleAcceptingContainerSummary'
      ],
    ).find((s) => s['Number'] === partial.number);
    expect(entry?.['ActualQuantity']).toBe('1.000');
    expect(entry?.['TargetQuantity']).toBe('2.000');
  });

  it('9: FinishArticleAcceptingContainer succeeds and changes nothing', async () => {
    const part = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 2, received: 1 },
    ]);

    const result = await world.call('FinishArticleAcceptingContainer', {
      Id: order.id,
    });

    expect(result['StatusCode']).toBe('0');
    expect(await receivedOf(order.itemIds[0])).toBe(1);
  });

  it('10: module accepting off is a type-3 error, and a user without purchase.order.receive is refused', async () => {
    const off = await seedScannerIntegration(prisma, world.tenant, {
      modules: ['ARTICLE_STORAGE_INFO'],
      name: 'AS-2a off',
    });
    await mapScannerStorage(prisma, world.tenant, off, {
      storageCode: 'PARTS',
      siteId: world.siteId,
    });
    const offUser = await linkScannerUser(prisma, world.tenant, off, {
      role: 'SALES',
      siteId: world.siteId,
    });
    const disabled = await callSoapOperation(
      app,
      off,
      'GetArticleAcceptingContainers',
      { UserId: offUser, StorageLocation: 'PARTS' },
    );
    expect(disabled['StatusCode']).toBe('A30903');

    const tech = await seedAcceptingWorld(
      app,
      prisma,
      'autoscan-accepting-tech',
      {
        role: 'TECH',
      },
    );
    try {
      const part = await seedArticle(tech);
      const order = await seedPurchaseOrder(tech, [
        { itemId: part.id, quantity: 1 },
      ]);
      const read = await tech.call('GetArticleAcceptingContainers', {});
      expect(read['StatusCode']).toBe('A30904');
      const write = await tech.call(
        'UpdateAcceptedArticleQuantityForLineItem',
        {
          ArticleAcceptingContainerId: order.id,
          ArticleAcceptingLineItemId: order.itemIds[0],
          QuantityDifference: '1',
        },
      );
      expect(write['StatusCode']).toBe('A30904');
      expect(
        Number(
          (
            await tech.tp().purchaseOrderItem.findFirstOrThrow({
              where: { id: order.itemIds[0] },
            })
          ).quantity_received,
        ),
      ).toBe(0);
    } finally {
      await cleanupTestTenantGraph(prisma, tech.tenant.tenantId);
    }
  });
});
