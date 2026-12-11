import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  asList,
  seedAcceptingWorld,
  seedArticle,
  seedPurchaseOrder,
  uniqueSuffix,
  type AcceptingWorld,
} from './helpers/scanner-accepting-fixtures.js';
import {
  callSoapOperation,
  linkScannerUser,
  mapScannerStorage,
  seedScannerIntegration,
} from './helpers/scanner-fixtures.js';
import { cleanupTestTenantGraph } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const NOT_FOUND = 'A40401';
const MODULES = ['ARTICLE_ACCEPTING', 'ARTICLE_STORING'];

/** The site-local day the summary shows, from the same clock the line was created with. */
const viennaDay = (date: Date): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Vienna',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);

describe('autoscan put-away task list (e2e, AUT-2439)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let world: AcceptingWorld;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    world = await seedAcceptingWorld(app, prisma, 'autoscan-putaway-summary', {
      modules: MODULES,
      receivingBin: true,
    });
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, world.tenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  const summariesOf = async (
    call: AcceptingWorld['call'] = world.call,
  ): Promise<Record<string, any>[]> => {
    const result = await call('GetArticleStoringContainerSummaries', {});
    expect(result['StatusCode']).toBe('0');
    return asList(
      result['ArticleStoringContainerSummaries']?.[
        'ArticleStoringContainerSummary'
      ],
    );
  };

  const numbers = async (call?: AcceptingWorld['call']) =>
    (await summariesOf(call)).map((s) => s['Number']);

  const accept = (
    order: { id: string },
    lineId: string,
    quantity: string,
    call: AcceptingWorld['call'] = world.call,
  ) =>
    call('UpdateAcceptedArticleQuantityForLineItem', {
      ArticleAcceptingContainerId: order.id,
      ArticleAcceptingLineItemId: lineId,
      QuantityDifference: quantity,
    });

  const putawayLine = (itemId: string) =>
    world.tp().putawayLine.findFirstOrThrow({
      where: { purchase_order_item_id: itemId },
    });

  const putAway = (
    orderId: string,
    lineId: string,
    code: string,
    quantity: string,
    call: AcceptingWorld['call'] = world.call,
  ) =>
    call('PutArticleIntoStorageForLineItem', {
      ArticleStoringContainerId: orderId,
      LineItemId: lineId,
      StorageCode: code,
      Quantity: quantity,
    });

  /** An order whose lines are all accepted in full into the receiving bin. */
  const received = async (
    quantities: number[],
    orderNumber?: string,
    call: AcceptingWorld['call'] = world.call,
  ) => {
    const parts: Array<{ id: string; sku: string }> = [];
    for (let i = 0; i < quantities.length; i += 1) {
      parts.push(await seedArticle(world, { defaultBin: 'R-12' }));
    }
    const order = await seedPurchaseOrder(
      world,
      quantities.map((quantity, i) => ({ itemId: parts[i].id, quantity })),
      { orderNumber },
    );
    for (let i = 0; i < quantities.length; i += 1) {
      const result = await accept(
        order,
        order.itemIds[i],
        String(quantities[i]),
        call,
      );
      expect(result['StatusCode']).toBe('0');
    }
    return { order, parts };
  };

  it('1: an open order is listed with its net quantities and opens by its exact number', async () => {
    const { order } = await received([4]);

    const row = (await summariesOf()).find((s) => s['Number'] === order.number);

    expect(row).toMatchObject({
      Number: order.number,
      DescriptiveNumber: order.number,
      ActualQuantity: '0.000',
      TargetQuantity: '4.000',
      Unit: 'pcs',
    });
    expect(row?.['NoticeSummary']).toBeUndefined();
    const line = await putawayLine(order.itemIds[0]);
    expect(row?.['Date']).toBe(viennaDay(line.created_at));
    const opened = await world.call('GetArticleStoringContainers', {
      Filter: order.number,
    });
    const containers = asList<Record<string, any>>(
      opened['ArticleStoringContainers']['ArticleStoringContainer'],
    );
    expect(containers.map((c) => c['Id'])).toEqual([order.id]);
  });

  it('2: partial storing keeps the progress, finished lines count, and the task disappears after the last position', async () => {
    const { order } = await received([2, 3]);
    const first = await putawayLine(order.itemIds[0]);
    const second = await putawayLine(order.itemIds[1]);
    const rowOf = async () =>
      (await summariesOf()).find((s) => s['Number'] === order.number);

    expect((await putAway(order.id, first.id, 'R-12', '2'))['StatusCode']).toBe(
      '0',
    );
    // The finished line stays in the open order's progress.
    expect(await rowOf()).toMatchObject({
      ActualQuantity: '2.000',
      TargetQuantity: '5.000',
    });

    expect(
      (await putAway(order.id, second.id, 'R-12', '1'))['StatusCode'],
    ).toBe('0');
    expect(await rowOf()).toMatchObject({
      ActualQuantity: '3.000',
      TargetQuantity: '5.000',
    });

    expect(
      (await putAway(order.id, second.id, 'R-12', '2'))['StatusCode'],
    ).toBe('0');
    expect(await rowOf()).toBeUndefined();
  });

  it('3: mixed units give no quantities and an empty unit', async () => {
    const { order, parts } = await received([1, 2]);
    await world.tp().catalogItem.update({
      where: { id: parts[1].id },
      data: { unit: 'l' },
    });

    const row = (await summariesOf()).find((s) => s['Number'] === order.number);

    expect(row?.['ActualQuantity']).toBe('');
    expect(row?.['TargetQuantity']).toBe('');
    expect(row?.['Unit']).toBe('');
  });

  it('4: similar order numbers: the exact number opens only that order, a fragment still narrows', async () => {
    const base = `SIM${uniqueSuffix()}`;
    const short = await received([1], base);
    const long = await received([1], `${base}0`);

    const exact = await world.call('GetArticleStoringContainers', {
      Filter: base.toLowerCase(),
    });
    const ids = asList<Record<string, any>>(
      exact['ArticleStoringContainers']['ArticleStoringContainer'],
    ).map((c) => c['Id']);
    const fragment = await world.call('GetArticleStoringContainers', {
      Filter: base.slice(0, -1),
    });
    const fragmentIds = asList<Record<string, any>>(
      fragment['ArticleStoringContainers']['ArticleStoringContainer'],
    ).map((c) => c['Id']);

    expect(ids).toEqual([short.order.id]);
    expect(fragmentIds.sort()).toEqual([short.order.id, long.order.id].sort());
    const listed = await numbers();
    expect(listed).toEqual(expect.arrayContaining([base, `${base}0`]));
  });

  describe('scope of the mapping', () => {
    let warehouseB: string;
    let weB: string;
    let callB: AcceptingWorld['call'];
    let callAnyBin: AcceptingWorld['call'];
    let callOtherBin: AcceptingWorld['call'];

    beforeAll(async () => {
      const tp = world.tp();
      const base = { tenant_id: world.tenant.tenantId, site_id: world.siteId };
      warehouseB = (
        await tp.storageLocation.create({
          data: {
            ...base,
            code: 'WH-B',
            name: 'Warehouse B',
            type: 'warehouse',
          },
        })
      ).id;
      weB = (
        await tp.storageLocation.create({
          data: {
            ...base,
            code: 'WE-B',
            name: 'WE B',
            type: 'bin',
            is_system: true,
            parent_id: warehouseB,
          },
        })
      ).id;
      const otherBin = (
        await tp.storageLocation.create({
          data: {
            ...base,
            code: 'WE-A2',
            name: 'WE A2',
            type: 'bin',
            is_system: true,
            parent_id: world.warehouseId,
          },
        })
      ).id;
      const mappings = [
        {
          storageCode: 'PARTS-B',
          warehouseLocationId: warehouseB,
          receivingBinId: weB,
        },
        // The receiving bin is optional: root only.
        { storageCode: 'PARTS-ANY', warehouseLocationId: world.warehouseId },
        // Another receiving bin of warehouse A.
        {
          storageCode: 'PARTS-A2',
          warehouseLocationId: world.warehouseId,
          receivingBinId: otherBin,
        },
      ];
      for (const mapping of mappings) {
        await mapScannerStorage(prisma, world.tenant, world.scanner, {
          siteId: world.siteId,
          ...mapping,
        });
      }
      const callAs =
        (code: string): AcceptingWorld['call'] =>
        (operation, fields) =>
          callSoapOperation(app, world.scanner, operation, {
            UserId: world.userId,
            StorageLocation: code,
            ...fields,
          });
      callB = callAs('PARTS-B');
      callAnyBin = callAs('PARTS-ANY');
      callOtherBin = callAs('PARTS-A2');
    });

    it('5: two warehouse roots of one site never see each other', async () => {
      const inA = await received([2]);
      const part = await seedArticle(world);
      const orderB = await seedPurchaseOrder(world, [
        { itemId: part.id, quantity: 3 },
      ]);
      expect(
        (await accept(orderB, orderB.itemIds[0], '3', callB))['StatusCode'],
      ).toBe('0');
      const lineB = await putawayLine(orderB.itemIds[0]);
      expect(lineB.receiving_bin_id).toBe(weB);

      expect(await numbers(callB)).toContain(orderB.number);
      expect(await numbers(callB)).not.toContain(inA.order.number);
      expect(await numbers(world.call)).not.toContain(orderB.number);
      const detail = await world.call('GetArticleStoringContainers', {
        Filter: orderB.number,
      });
      expect(
        asList(detail['ArticleStoringContainers']?.['ArticleStoringContainer']),
      ).toEqual([]);
      // A guessed line id of the other root is not writable either.
      const refused = await putAway(orderB.id, lineB.id, 'R-12', '1');
      expect(refused['StatusCode']).toBe(NOT_FOUND);
      expect(
        (await putawayLine(orderB.itemIds[0])).quantity_stored.toString(),
      ).toBe('0');
    });

    it('6: a mapping without receiving bin sees all lines of its root, a mapping with another bin none of them', async () => {
      const { order } = await received([1]);

      expect(await numbers(callAnyBin)).toContain(order.number);
      expect(await numbers(callOtherBin)).not.toContain(order.number);
      const line = await putawayLine(order.itemIds[0]);
      const refused = await putAway(
        order.id,
        line.id,
        'R-12',
        '1',
        callOtherBin,
      );
      expect(refused['StatusCode']).toBe(NOT_FOUND);
      const stored = await putAway(order.id, line.id, 'R-12', '1', callAnyBin);
      expect(stored['StatusCode']).toBe('0');
    });
  });

  it('7: an empty list when nothing is open', async () => {
    const empty = await seedAcceptingWorld(
      app,
      prisma,
      'autoscan-putaway-empty',
      {
        modules: MODULES,
        receivingBin: true,
      },
    );
    try {
      expect(await summariesOf(empty.call)).toEqual([]);
    } finally {
      await cleanupTestTenantGraph(prisma, empty.tenant.tenantId);
    }
  });

  it('8: module off is a type-3 error and a user without purchase.order.read is refused', async () => {
    const off = await seedScannerIntegration(prisma, world.tenant, {
      modules: ['ARTICLE_ACCEPTING'],
      name: 'AUT-2439 off',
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
      'GetArticleStoringContainerSummaries',
      { UserId: offUser, StorageLocation: 'PARTS' },
    );
    expect(disabled['StatusCode']).toBe('A30903');

    const tech = await seedAcceptingWorld(
      app,
      prisma,
      'autoscan-putaway-sum-tech',
      {
        role: 'TECH',
        modules: MODULES,
        receivingBin: true,
      },
    );
    try {
      const refused = await tech.call(
        'GetArticleStoringContainerSummaries',
        {},
      );
      expect(refused['StatusCode']).toBe('A30904');
    } finally {
      await cleanupTestTenantGraph(prisma, tech.tenant.tenantId);
    }
  });
});
