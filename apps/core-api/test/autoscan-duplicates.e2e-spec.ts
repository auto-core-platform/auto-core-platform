import { INestApplication } from '@nestjs/common';
import { TransactionType } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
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
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const asList = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

const SECOND = 1000;
const MINUTE = 60 * SECOND;

type Seeded = SeededScanner & { userId: string };

describe('autoscan ScannerWrite rows, serialisation and duplicate list (e2e, AUT-1191)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: LedgerService;
  let tenant: TestTenantResult;
  let mainSiteId: string;
  let seeded: Seeded;
  let adminBearer: string;
  const ids: Record<string, string> = {};
  let counter = 0;

  const tp = () => createTenantAwarePrisma(prisma, tenant.tenantId);

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ledger = app.get(LedgerService);
    tenant = await createTestTenant(prisma, 'autoscan-duplicates');
    adminBearer = `Bearer ${createTestAuthToken(app.get(AuthService), tenant, { role: 'ADMIN' })}`;
    mainSiteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    const warehouse = await tp().storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: mainSiteId,
        code: 'WH-D',
        name: 'WH-D',
        type: 'warehouse',
      },
    });
    for (const code of ['D-1', 'D-2']) {
      ids[code] = (
        await tp().storageLocation.create({
          data: {
            tenant_id: tenant.tenantId,
            site_id: mainSiteId,
            code,
            name: code,
            type: 'bin',
            parent_id: warehouse.id,
          },
        })
      ).id;
    }
    const scanner = await seedScannerIntegration(prisma, tenant, {
      modules: ['ARTICLE_STORAGE_INFO'],
      name: 'AS-1g',
    });
    await mapScannerStorage(prisma, tenant, scanner, {
      storageCode: 'PARTS',
      siteId: mainSiteId,
      warehouseLocationId: warehouse.id,
    });
    const userId = await linkScannerUser(prisma, tenant, scanner, {
      role: 'SALES',
      siteId: mainSiteId,
    });
    seeded = { ...scanner, userId };
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  /** A fresh article with `quantity` posted into bin D-1 through the ledger. */
  async function article(quantity: number) {
    counter += 1;
    const sku = `AS1G-${counter}`;
    const item = await tp().catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku,
        name: `Part ${sku}`,
        cost_price: 5,
        retail_price: 9,
      },
    });
    await runWithTenantContext(
      tenant.tenantId,
      () =>
        ledger.recordTransactions([
          {
            itemId: item.id,
            locationId: ids['D-1'],
            quantity,
            type: TransactionType.PURCHASE_RECEIPT,
            referenceId: `AS1G-${counter}`,
            costBasis: 5,
          },
        ]),
      {
        userId: tenant.firebaseUid,
        email: tenant.email,
        activeSiteId: mainSiteId,
      },
    );
    return { sku, id: item.id };
  }

  const transfer = (sku: string, quantity: string) =>
    callSoapOperation(app, seeded, 'TransferArticle', {
      UserId: seeded.userId,
      StorageLocation: 'PARTS',
      ArticleNumber: sku,
      FromStorageCode: 'D-1',
      ToStorageCode: 'D-2',
      Quantity: quantity,
    });

  const writesOf = (itemId: string) =>
    tp().scannerWrite.findMany({
      where: { catalog_item_id: itemId },
      orderBy: { committed_at: 'asc' },
    });

  /** The scanner clock moves on: the stored commit time of every earlier write of the article shifts back. */
  const ageWrites = (itemId: string, ms: number) =>
    tp().scannerWrite.updateMany({
      where: { catalog_item_id: itemId },
      data: { committed_at: new Date(Date.now() - ms) },
    });

  const movementGroups = async (itemId: string) =>
    (
      await tp().inventoryTransaction.findMany({
        where: { item_id: itemId, type: TransactionType.TRANSFER_OUT },
        orderBy: { seq: 'asc' },
        select: { movement_group_id: true },
      })
    ).map((row) => row.movement_group_id);

  it('1: two identical transfers 5 s apart both post and neither is flagged', async () => {
    const part = await article(10);
    await transfer(part.sku, '1');
    await ageWrites(part.id, 5 * SECOND);
    const second = await transfer(part.sku, '1');

    expect(second['StatusCode']).toBe('0');
    const rows = await writesOf(part.id);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.flagged_duplicate)).toEqual([false, false]);
    expect(await movementGroups(part.id)).toHaveLength(2);
  });

  it('2: two identical transfers 2 min apart both post, the second is flagged and listed', async () => {
    const part = await article(10);
    const first = await transfer(part.sku, '2');
    await ageWrites(part.id, 2 * MINUTE);
    const second = await transfer(part.sku, '2');

    expect(first['StatusCode']).toBe('0');
    expect(second['StatusCode']).toBe('0');
    const rows = await writesOf(part.id);
    expect(rows.map((r) => r.flagged_duplicate)).toEqual([false, true]);
    expect(rows[1].duplicate_of_id).toBe(rows[0].id);
    expect(rows[1].operation).toBe('TransferArticle');
    expect(rows[1].quantity.toString()).toBe('2');
    expect(rows[1].source_location_id).toBe(ids['D-1']);
    expect(rows[1].target_location_id).toBe(ids['D-2']);
    // Nothing is reversed or rejected: both ledger groups exist and the stock moved twice.
    const groups = await movementGroups(part.id);
    expect(new Set(groups).size).toBe(2);
    expect(groups).toEqual(rows.map((r) => r.movement_group_id));

    const res = await request(app.getHttpServer())
      .get('/api/scanner-integrations/duplicate-writes')
      .set('Authorization', adminBearer)
      .expect(200);
    const entry = res.body.data.find(
      (e: { articleNumber: string }) => e.articleNumber === part.sku,
    );
    expect(entry).toEqual(
      expect.objectContaining({
        operation: 'TransferArticle',
        quantity: '2.000',
        movementGroupId: rows[1].movement_group_id,
        articleName: `Part ${part.sku}`,
      }),
    );
    expect(entry.userEmail).toEqual(expect.stringContaining('@'));
    expect(
      new Date(entry.earlierCommittedAt).getTime() <
        new Date(entry.committedAt).getTime(),
    ).toBe(true);
    // The unflagged first write is not listed.
    expect(
      res.body.data.filter(
        (e: { articleNumber: string }) => e.articleNumber === part.sku,
      ),
    ).toHaveLength(1);
  });

  it('3: two identical transfers 11 min apart are not flagged', async () => {
    const part = await article(10);
    await transfer(part.sku, '1');
    await ageWrites(part.id, 11 * MINUTE);
    await transfer(part.sku, '1');

    const rows = await writesOf(part.id);
    expect(rows.map((r) => r.flagged_duplicate)).toEqual([false, false]);
  });

  it('3b: a different quantity 2 min later is not a repeat', async () => {
    const part = await article(10);
    await transfer(part.sku, '1');
    await ageWrites(part.id, 2 * MINUTE);
    await transfer(part.sku, '2');

    const rows = await writesOf(part.id);
    expect(rows.map((r) => r.flagged_duplicate)).toEqual([false, false]);
  });

  it('4: two identical writes arriving together run one after the other and the second sees the first total', async () => {
    const part = await article(5);
    const results = await Promise.all([
      transfer(part.sku, '1'),
      transfer(part.sku, '1'),
    ]);

    const inD2 = results.map((result) =>
      Number(
        asList<Record<string, any>>(
          result['Article']?.ActualStorages?.Storage,
        ).find((s) => s['Code'] === 'D-2')?.['Quantity'],
      ),
    );
    expect(results.map((r) => r['StatusCode'])).toEqual(['0', '0']);
    expect(Math.max(...inD2)).toBe(2);
    const stock = await tp().inventoryStock.findFirst({
      where: { catalog_item_id: part.id, location_id: ids['D-2'] },
    });
    expect(Number(stock?.quantity_on_hand)).toBe(2);
    const rows = await writesOf(part.id);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.flagged_duplicate)).toEqual([false, false]);
    expect(rows[0].committed_at.getTime()).toBeLessThanOrEqual(
      rows[1].committed_at.getTime(),
    );
  });

  it('5: a failed write leaves no ScannerWrite row', async () => {
    const part = await article(1);
    const result = await transfer(part.sku, '5');

    expect(result['StatusCode']).not.toBe('0');
    expect(await writesOf(part.id)).toHaveLength(0);
  });

  it('6: the table holds no request body', async () => {
    const columns = await prisma.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns WHERE table_name = 'scanner_writes'`;
    const names = columns.map((c) => c.column_name);
    expect(names).toEqual(
      expect.arrayContaining(['fingerprint', 'movement_group_id']),
    );
    expect(names.filter((n) => /body|payload|request|xml/i.test(n))).toEqual(
      [],
    );
  });
});
