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

const asList = <T>(value: T | T[] | '' | undefined): T[] =>
  value === undefined || value === ''
    ? []
    : Array.isArray(value)
      ? value
      : [value];

describe('autoscan inventory acquisition (e2e, AUT-1198)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let mainSiteId: string;
  let adminToken: string;
  let counterA: Scanner;
  let counterB: Scanner;
  let mechanic: Scanner;
  let disabled: Scanner;

  const tp = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const today = () => new Date().toISOString().slice(0, 10);

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'autoscan-inventory');
    mainSiteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    adminToken = createTestAuthToken(app.get(AuthService), tenant);
    counterA = await seed(['INVENTORY'], 'ADMIN');
    counterB = await seed(['INVENTORY'], 'ADMIN');
    mechanic = await seed(['INVENTORY'], 'TECH');
    disabled = await seed(['ARTICLE_STORAGE_INFO'], 'ADMIN');
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  async function seed(modules: string[], role: 'ADMIN' | 'TECH') {
    const scanner = await seedScannerIntegration(prisma, tenant, {
      modules,
      name: `AS-3c ${role}`,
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

  const web = (method: 'post', path: string, body: object = {}) =>
    request(app.getHttpServer())
      [method](`/api/inventory-counts${path}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(body);

  type Fixture = {
    countId: string;
    number: string;
    lineId: string;
    itemId: string;
    sku: string;
    binId: string;
    binCode: string;
  };

  const bin = async (code: string) =>
    (
      await tp().storageLocation.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: mainSiteId,
          code,
          name: `Bin ${code}`,
          type: 'bin',
        },
      })
    ).id;

  const article = async (stamp: string) =>
    tp().catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `AS3C-${stamp}`,
        name: `Brake pad ${stamp}`,
        cost_price: 5,
        retail_price: 9,
      },
    });

  /** An opened count (web API) with one line: 5 booked of a fresh article in a fresh bin. */
  async function openCount(blindCount = false): Promise<Fixture> {
    const stamp = randomUUID().slice(0, 8);
    const item = await article(stamp);
    const binCode = `BIN-${stamp}`.toUpperCase();
    const binId = await bin(binCode);
    await tp().inventoryStock.create({
      data: {
        tenant_id: tenant.tenantId,
        catalog_item_id: item.id,
        site_id: mainSiteId,
        location_id: binId,
        quantity_on_hand: 5,
      },
    });
    const created = await web('post', '', {
      scope: 'ITEM_LIST',
      itemIds: [item.id],
      effectiveDate: today(),
      blindCount,
    }).expect(201);
    await web('post', `/${created.body.id}/open`).expect(200);
    const line = await tp().inventoryCountLine.findFirstOrThrow({
      where: { count_id: created.body.id },
    });
    return {
      countId: created.body.id,
      number: created.body.countNumber,
      lineId: line.id,
      itemId: item.id,
      sku: item.sku,
      binId,
      binCode,
    };
  }

  const statusOf = async (countId: string) =>
    (await tp().inventoryCount.findFirstOrThrow({ where: { id: countId } }))
      .status;

  const entriesOf = (lineId: string) =>
    tp().inventoryCountEntry.findMany({
      where: { line_id: lineId },
      orderBy: { createdAt: 'asc' },
    });

  const ledgerRows = (itemId: string) =>
    tp().inventoryTransaction.count({ where: { item_id: itemId } });

  const lineOf = (result: Result, lineId: string) =>
    asList<Result>(
      result['InventoryAcquisition']?.InventoryAcquisitionLineItems
        ?.InventoryAcquisitionLineItem,
    ).find((l) => l['Id'] === lineId);

  const summaries = async (scanner: Scanner) =>
    asList<Result>(
      (await call(scanner, 'GetInventoryAcquisitionSummaries'))[
        'InventoryAcquisitionSummaries'
      ]?.InventoryAcquisitionSummary,
    );

  const update = (
    scanner: Scanner,
    f: Fixture,
    quantity: string,
    fields: Record<string, string> = {},
  ) =>
    call(scanner, 'UpdateInventoryAcquisitionLineItem', {
      InventoryAcquisitionId: f.countId,
      InventoryAcquisitionLineItemId: f.lineId,
      Quantity: quantity,
      ...fields,
    });

  it('summaries: no open count shows an empty list', async () => {
    const result = await call(counterA, 'GetInventoryAcquisitionSummaries');

    expect(result['StatusCode']).toBe('0');
    expect(await summaries(counterA)).toEqual([]);
  });

  it('summaries: lists open counts with totals, not drafts or completed counts', async () => {
    const f = await openCount();
    const draft = await web('post', '', {
      scope: 'SITE',
      effectiveDate: today(),
    }).expect(201);
    await update(counterA, f, '3');

    const list = await summaries(counterA);

    const mine = list.find((s) => s['Number'] === f.number);
    expect(mine).toMatchObject({
      DescriptiveNumber: f.number,
      ActualQuantity: '3.000',
      TargetQuantity: '5.000',
      Unit: 'pcs',
    });
    expect(list.map((s) => s['Number'])).not.toContain(draft.body.countNumber);

    await web('post', `/${f.countId}/complete`).expect(200);
    expect((await summaries(counterA)).map((s) => s['Number'])).not.toContain(
      f.number,
    );
  });

  it('1: two counters init the same count: status COUNTING once, both get the lines', async () => {
    const f = await openCount();
    const before = await tp().inventoryCount.findFirstOrThrow({
      where: { id: f.countId },
    });
    expect(before.status).toBe('OPEN');

    const [a, b] = await Promise.all([
      call(counterA, 'InitInventoryAcquisition', { Id: f.countId }),
      call(counterB, 'InitInventoryAcquisition', { Id: f.countId }),
    ]);

    for (const result of [a, b]) {
      expect(result['StatusCode']).toBe('0');
      expect(result['InventoryAcquisition']).toMatchObject({
        Id: f.countId,
        Number: f.number,
        SupportsInit: 'true',
        SupportsAddLineItem: 'true',
      });
      expect(lineOf(result, f.lineId)).toMatchObject({
        StorageCode: f.binCode,
        TargetQuantity: '5.000',
        ActualQuantity: '0.000',
        IsAcquired: 'false',
        Article: { Number: f.sku },
      });
    }
    const after = await tp().inventoryCount.findFirstOrThrow({
      where: { id: f.countId },
    });
    expect(after.status).toBe('COUNTING');
    expect(after.version).toBe(before.version + 1);

    const later = await call(counterA, 'InitInventoryAcquisition', {
      Id: f.countId,
    });
    expect(later['StatusCode']).toBe('0');
    expect(
      (
        await tp().inventoryCount.findFirstOrThrow({
          where: { id: f.countId },
        })
      ).version,
    ).toBe(after.version);
  });

  it('AUT-2118: init returns the lines in walking order (bin natural, then part number)', async () => {
    const stamp = randomUUID().slice(0, 8);
    // Created in a non-walking order on purpose: GEN, A10, A2.
    const specs = [
      { code: `GEN-${stamp}`, sku: `AS3C-W-${stamp}-3` },
      { code: `A10-${stamp}`, sku: `AS3C-W-${stamp}-2` },
      { code: `A2-${stamp}`, sku: `AS3C-W-${stamp}-1` },
    ];
    const itemIds: string[] = [];
    for (const spec of specs) {
      const binId = await bin(spec.code);
      const item = await tp().catalogItem.create({
        data: {
          tenant_id: tenant.tenantId,
          sku: spec.sku,
          name: spec.sku,
          cost_price: 5,
          retail_price: 9,
        },
      });
      itemIds.push(item.id);
      await tp().inventoryStock.create({
        data: {
          tenant_id: tenant.tenantId,
          catalog_item_id: item.id,
          site_id: mainSiteId,
          location_id: binId,
          quantity_on_hand: 2,
        },
      });
    }
    const created = await web('post', '', {
      scope: 'ITEM_LIST',
      itemIds,
      effectiveDate: today(),
    }).expect(201);
    await web('post', `/${created.body.id}/open`).expect(200);

    const skusOf = (result: Result) =>
      asList<Result>(
        result['InventoryAcquisition']?.InventoryAcquisitionLineItems
          ?.InventoryAcquisitionLineItem,
      ).map((line) => line['Article']?.Number);
    const expected = [specs[2].sku, specs[1].sku, specs[0].sku];

    const init = await call(counterA, 'InitInventoryAcquisition', {
      Id: created.body.id,
    });
    expect(skusOf(init)).toEqual(expected);
    const again = await call(counterB, 'InitInventoryAcquisition', {
      Id: created.body.id,
    });
    expect(skusOf(again)).toEqual(expected);
  });

  it('2: a counter sends 7 then 8: two entries exist and the line shows 8', async () => {
    const f = await openCount();

    const first = await update(counterA, f, '7');
    const second = await update(counterA, f, '8');

    expect(first['LineItem']).toMatchObject({
      Id: f.lineId,
      ActualQuantity: '7.000',
      IsAcquired: 'true',
    });
    expect(second['StatusCode']).toBe('0');
    expect(second['LineItem']['ActualQuantity']).toBe('8.000');
    const entries = await entriesOf(f.lineId);
    expect(entries.map((e) => Number(e.quantity))).toEqual([7, 8]);
    expect(
      entries.every((e) => e.installation_id === counterA.installationId),
    ).toBe(true);
    const head = await tp().inventoryTransaction.aggregate({
      _max: { seq: true },
      where: { site_id: mainSiteId },
    });
    expect(entries[1].ledger_seq_at_count).toBe(head._max.seq ?? 0n);
    const line = await tp().inventoryCountLine.findFirstOrThrow({
      where: { id: f.lineId },
    });
    expect(Number(line.counted_qty)).toBe(8);
    expect(await statusOf(f.countId)).toBe('COUNTING');
    const shown = await call(counterB, 'GetInventoryAcquisition', {
      InventoryAcquisitionNumber: f.number,
    });
    expect(lineOf(shown, f.lineId)?.['ActualQuantity']).toBe('8.000');
  });

  it('2b: a line is found by article and bin when the scanner has no line id', async () => {
    const f = await openCount();
    // A decimal comma count needs a unit that is not counted in whole pieces.
    await tp().catalogItem.updateMany({
      where: { sku: f.sku },
      data: { unit: 'l' },
    });

    const result = await call(counterA, 'UpdateInventoryAcquisitionLineItem', {
      InventoryAcquisitionNumber: f.number,
      ArticleNumber: f.sku,
      StorageCode: f.binCode,
      Quantity: '2,5',
    });

    expect(result['LineItem']).toMatchObject({
      Id: f.lineId,
      ActualQuantity: '2.500',
    });
  });

  it('3: an unknown article found in a bin adds a line with expected 0', async () => {
    const f = await openCount();
    const stamp = randomUUID().slice(0, 8);
    const stranger = await article(stamp);
    const otherBinCode = `BIN-${stamp}`.toUpperCase();
    await bin(otherBinCode);

    const added = await call(counterA, 'AddInventoryAcquisitionLineItem', {
      InventoryAcquisitionId: f.countId,
      StorageCode: otherBinCode,
      ArticleNumber: stranger.sku,
    });

    expect(added['StatusCode']).toBe('0');
    expect(added['LineItem']).toMatchObject({
      StorageCode: otherBinCode,
      TargetQuantity: '0.000',
      ActualQuantity: '0.000',
      IsAcquired: 'false',
      Article: { Number: stranger.sku },
    });
    const row = await tp().inventoryCountLine.findFirstOrThrow({
      where: { id: added['LineItem']['Id'] },
    });
    expect(row).toMatchObject({
      count_id: f.countId,
      added_on_scanner: true,
    });
    expect(Number(row.expected_qty_snapshot)).toBe(0);

    const again = await call(counterB, 'AddInventoryAcquisitionLineItem', {
      InventoryAcquisitionId: f.countId,
      StorageCode: otherBinCode,
      ArticleNumber: stranger.sku,
    });
    expect(again['LineItem']['Id']).toBe(added['LineItem']['Id']);
    expect(
      await tp().inventoryCountLine.count({ where: { count_id: f.countId } }),
    ).toBe(2);

    const counted = await call(counterA, 'UpdateInventoryAcquisitionLineItem', {
      InventoryAcquisitionId: f.countId,
      InventoryAcquisitionLineItemId: added['LineItem']['Id'],
      Quantity: '4',
    });
    expect(counted['LineItem']['ActualQuantity']).toBe('4.000');
  });

  it('AUT-2365: a scanner add-line for a pair another live count holds is refused as a conflict and writes nothing', async () => {
    const holder = await openCount();
    const other = await openCount();

    const refused = await call(counterA, 'AddInventoryAcquisitionLineItem', {
      InventoryAcquisitionId: other.countId,
      StorageCode: holder.binCode,
      ArticleNumber: holder.sku,
    });

    expect(refused['StatusCode']).toBe('A20501');
    expect(
      await tp().inventoryCountLine.count({
        where: { count_id: other.countId },
      }),
    ).toBe(1);
  });

  it('3b: an unknown article or bin is not found (type 4)', async () => {
    const f = await openCount();

    const noArticle = await call(counterA, 'AddInventoryAcquisitionLineItem', {
      InventoryAcquisitionId: f.countId,
      StorageCode: f.binCode,
      ArticleNumber: `NOPE-${randomUUID()}`,
    });
    const noBin = await call(counterA, 'AddInventoryAcquisitionLineItem', {
      InventoryAcquisitionId: f.countId,
      StorageCode: `NOPE-${randomUUID().slice(0, 8)}`,
      ArticleNumber: f.sku,
    });

    expect(noArticle['StatusCode']).toBe('A40501');
    expect(noBin['StatusCode']).toBe('A40501');
    expect(
      await tp().inventoryCountLine.count({ where: { count_id: f.countId } }),
    ).toBe(1);
  });

  it('4: a counter finishes: the count stays COUNTING and no ledger row is written', async () => {
    const f = await openCount();
    await update(counterA, f, '6');
    const rowsBefore = await ledgerRows(f.itemId);

    const finished = await call(counterA, 'FinishInventoryAcquisition', {
      InventoryAcquisitionId: f.countId,
    });
    const again = await call(counterA, 'FinishInventoryAcquisition', {
      InventoryAcquisitionNumber: f.number,
    });

    expect(finished['StatusCode']).toBe('0');
    expect(again['StatusCode']).toBe('0');
    const count = await tp().inventoryCount.findFirstOrThrow({
      where: { id: f.countId },
    });
    expect(count.status).toBe('COUNTING');
    expect(count.posted_at).toBeNull();
    expect(count.completed_at).toBeNull();
    const link = await tp().scannerUserLink.findFirstOrThrow({
      where: { scanner_user_id: counterA.userId },
    });
    expect(count.finished_counter_ids).toEqual([link.user_id]);
    expect(await ledgerRows(f.itemId)).toBe(rowsBefore);

    const other = await update(counterB, f, '5');
    expect(other['StatusCode']).toBe('0');
    expect(await statusOf(f.countId)).toBe('COUNTING');
  });

  it('5: a blind count shows TargetQuantity 0 on lines, after an add and in the summary', async () => {
    const f = await openCount(true);

    const init = await call(counterA, 'InitInventoryAcquisition', {
      Id: f.countId,
    });
    const got = await call(counterB, 'GetInventoryAcquisition', {
      InventoryAcquisitionNumber: f.number,
    });
    const counted = await update(counterA, f, '4');

    expect(lineOf(init, f.lineId)?.['TargetQuantity']).toBe('0.000');
    expect(lineOf(got, f.lineId)?.['TargetQuantity']).toBe('0.000');
    expect(counted['LineItem']['TargetQuantity']).toBe('0.000');
    const mine = (await summaries(counterA)).find(
      (s) => s['Number'] === f.number,
    );
    expect(mine?.['TargetQuantity']).toBe('0.000');
    const row = await tp().inventoryCountLine.findFirstOrThrow({
      where: { id: f.lineId },
    });
    expect(Number(row.expected_qty_snapshot)).toBe(5);
  });

  it('6: a COMPLETED count refuses updates, adds, init and finish (type 2)', async () => {
    const f = await openCount();
    await update(counterA, f, '5');
    await web('post', `/${f.countId}/complete`).expect(200);

    const refused = [
      await update(counterA, f, '9'),
      await call(counterA, 'AddInventoryAcquisitionLineItem', {
        InventoryAcquisitionId: f.countId,
        StorageCode: f.binCode,
        ArticleNumber: f.sku,
      }),
      await call(counterA, 'InitInventoryAcquisition', { Id: f.countId }),
      await call(counterA, 'FinishInventoryAcquisition', {
        InventoryAcquisitionId: f.countId,
      }),
    ];

    for (const result of refused) {
      expect(result['StatusCode']).toBe('A20501');
    }
    expect((await entriesOf(f.lineId)).map((e) => Number(e.quantity))).toEqual([
      5,
    ]);
    expect(await statusOf(f.countId)).toBe('COMPLETED');
  });

  it('anti: a negative or invalid count is refused (type 1) and writes no entry', async () => {
    const f = await openCount();

    for (const quantity of ['-1', '-0.5', 'abc', '']) {
      const result = await update(counterA, f, quantity);
      expect(result['StatusCode']).toBe('A10502');
      expect(result['DisplayMessage']).not.toBe('');
    }

    expect(await entriesOf(f.lineId)).toEqual([]);
    expect(await statusOf(f.countId)).toBe('OPEN');
    const zero = await update(counterA, f, '0');
    expect(zero['LineItem']['ActualQuantity']).toBe('0.000');
    expect(zero['LineItem']['IsAcquired']).toBe('true');
  });

  it('anti: the scanner cannot create, complete or post a count', async () => {
    const f = await openCount();

    for (const operation of [
      'CreateInventoryAcquisition',
      'CompleteInventoryAcquisition',
      'PostInventoryAcquisition',
    ]) {
      const result = await call(counterA, operation, {
        InventoryAcquisitionId: f.countId,
      });
      expect(result['StatusCode']).toBe('A10901');
    }
    expect(await statusOf(f.countId)).toBe('OPEN');
  });

  it('an unknown count number is not found (type 4)', async () => {
    const result = await call(counterA, 'GetInventoryAcquisition', {
      InventoryAcquisitionNumber: 'IV-1900-9999',
    });

    expect(result['StatusCode']).toBe('A40501');
  });

  it('a draft count is not offered to the scanner (type 4)', async () => {
    const draft = await web('post', '', {
      scope: 'SITE',
      effectiveDate: today(),
    }).expect(201);

    const result = await call(counterA, 'InitInventoryAcquisition', {
      Id: draft.body.id,
    });

    expect(result['StatusCode']).toBe('A40501');
    expect(await statusOf(draft.body.id)).toBe('DRAFT');
  });

  it('module inventory off: every operation answers type 3', async () => {
    const f = await openCount();

    for (const [operation, fields] of [
      ['GetInventoryAcquisitionSummaries', {}],
      ['GetInventoryAcquisition', { InventoryAcquisitionNumber: f.number }],
      ['InitInventoryAcquisition', { Id: f.countId }],
      [
        'AddInventoryAcquisitionLineItem',
        {
          InventoryAcquisitionId: f.countId,
          StorageCode: f.binCode,
          ArticleNumber: f.sku,
        },
      ],
      [
        'UpdateInventoryAcquisitionLineItem',
        {
          InventoryAcquisitionId: f.countId,
          InventoryAcquisitionLineItemId: f.lineId,
          Quantity: '1',
        },
      ],
      ['FinishInventoryAcquisition', { InventoryAcquisitionId: f.countId }],
    ] as const) {
      const result = await call(disabled, operation, fields);
      expect(result['StatusCode']).toBe('A30903');
    }
    expect(await entriesOf(f.lineId)).toEqual([]);
    expect(await statusOf(f.countId)).toBe('OPEN');
  });

  it('role matrix: a user without stock.count gets type 3 and writes nothing', async () => {
    const f = await openCount();

    for (const [operation, fields] of [
      ['GetInventoryAcquisitionSummaries', {}],
      ['InitInventoryAcquisition', { Id: f.countId }],
      [
        'UpdateInventoryAcquisitionLineItem',
        {
          InventoryAcquisitionId: f.countId,
          InventoryAcquisitionLineItemId: f.lineId,
          Quantity: '1',
        },
      ],
      ['FinishInventoryAcquisition', { InventoryAcquisitionId: f.countId }],
    ] as const) {
      const result = await call(mechanic, operation, fields);
      expect(result['StatusCode']).toBe('A30904');
    }
    expect(await entriesOf(f.lineId)).toEqual([]);
    expect(await statusOf(f.countId)).toBe('OPEN');
  });
});
