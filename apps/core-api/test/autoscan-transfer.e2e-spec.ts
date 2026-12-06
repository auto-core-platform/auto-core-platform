import { INestApplication } from '@nestjs/common';
import { TransactionType } from '@prisma/client';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SiteService } from '../src/site/site.service.js';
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
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const asList = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

type Seeded = SeededScanner & { userId: string };

describe('autoscan TransferArticle and default-bin operations (e2e, AUT-1190)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: LedgerService;
  let tenant: TestTenantResult;
  let mainSiteId: string;
  let seeded: Seeded;
  const ids: Record<string, string> = {};
  let counter = 0;

  const tp = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const inMainSite = <T>(fn: () => T) =>
    runWithTenantContext(tenant.tenantId, fn, {
      userId: tenant.firebaseUid,
      email: tenant.email,
      activeSiteId: mainSiteId,
    });

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ledger = app.get(LedgerService);
    tenant = await createTestTenant(prisma, 'autoscan-transfer');
    mainSiteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await seedLocations();
    seeded = await seedIntegration(['ARTICLE_STORAGE_INFO'], 'SALES');
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  const location = (
    siteId: string,
    code: string,
    type: 'warehouse' | 'bin',
    parentId?: string,
  ) =>
    tp().storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        code,
        name: code,
        type,
        parent_id: parentId ?? null,
      },
    });

  async function seedLocations() {
    const legalEntity = await tp().legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });
    const otherEntity = await tp().legalEntity.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Other GmbH',
        country_iso: 'DE',
        is_active: true,
      },
    });
    const siteService = app.get(SiteService);
    const [siteB, siteC] = await runWithTenantContext(tenant.tenantId, () =>
      Promise.all([
        siteService.createSite({
          legalEntityId: legalEntity.id,
          code: 'TRB',
          name: 'Branch B',
        }),
        siteService.createSite({
          legalEntityId: otherEntity.id,
          code: 'TRC',
          name: 'Branch C',
        }),
      ]),
    );
    const wh1 = await location(mainSiteId, 'WH-1', 'warehouse');
    const wh2 = await location(mainSiteId, 'WH-2', 'warehouse');
    for (const [code, parent] of [
      ['A-1', wh1],
      ['A-2', wh1],
      ['A-3', wh2],
    ] as const) {
      ids[code] = (await location(mainSiteId, code, 'bin', parent.id)).id;
    }
    await location(siteB.id, 'B-1', 'bin');
    await location(siteC.id, 'C-1', 'bin');
    ids['wh1'] = wh1.id;
    ids['wh2'] = wh2.id;
    ids['siteB'] = siteB.id;
    ids['siteC'] = siteC.id;
  }

  /** A fresh article with its stock posted through the ledger, so the ledger stays verifiable. */
  async function article(bins: Record<string, number>, reservedInA1 = 0) {
    counter += 1;
    const sku = `AS1F-${counter}`;
    const item = await tp().catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku,
        name: `Part ${sku}`,
        cost_price: 5,
        retail_price: 9,
      },
    });
    await inMainSite(() =>
      ledger.recordTransactions(
        Object.entries(bins).map(([code, quantity]) => ({
          itemId: item.id,
          locationId: ids[code],
          quantity,
          type: TransactionType.PURCHASE_RECEIPT,
          referenceId: `AS1F-${counter}-${code}`,
          costBasis: 5,
        })),
      ),
    );
    if (reservedInA1 > 0) {
      await tp().inventoryStock.updateMany({
        where: { catalog_item_id: item.id, location_id: ids['A-1'] },
        data: { quantity_reserved: reservedInA1 },
      });
    }
    return { sku, id: item.id };
  }

  async function seedIntegration(
    modules: string[],
    role: 'SALES' | 'TECH',
  ): Promise<Seeded> {
    const scanner = await seedScannerIntegration(prisma, tenant, {
      modules,
      name: 'AS-1f',
    });
    const mappings: [string, string, string?][] = [
      ['PARTS', mainSiteId, ids['wh1']],
      ['ACCESSORIES', mainSiteId, ids['wh2']],
      ['BRANCH', ids['siteB']],
      ['OTHERGMBH', ids['siteC']],
    ];
    for (const [storageCode, siteId, warehouseLocationId] of mappings) {
      await mapScannerStorage(prisma, tenant, scanner, {
        storageCode,
        siteId,
        warehouseLocationId,
      });
    }
    const userId = await linkScannerUser(prisma, tenant, scanner, {
      role,
      siteId: mainSiteId,
    });
    return { ...scanner, userId };
  }

  type Operation =
    | 'TransferArticle'
    | 'UpdateStorageForArticle'
    | 'RemoveStorageAssignmentFromArticle'
    | 'RemoveArticleFromStorage';

  const call = (
    s: Seeded,
    operation: Operation,
    fields: Record<string, string>,
  ) =>
    callSoapOperation(app, s, operation, {
      UserId: s.userId,
      StorageLocation: 'PARTS',
      ...fields,
    });

  const storages = (result: Record<string, any>) =>
    asList<Record<string, any>>(result['Article']?.ActualStorages?.Storage);

  const onHand = async (itemId: string, code: string) =>
    Number(
      (
        await tp().inventoryStock.findFirst({
          where: { catalog_item_id: itemId, location_id: ids[code] },
        })
      )?.quantity_on_hand ?? 0,
    );

  const defaultBin = async (itemId: string) =>
    (
      await tp().catalogItemDefaultLocation.findFirst({
        where: { catalog_item_id: itemId },
      })
    )?.location_id ?? null;

  const ledgerIsConsistent = (itemId: string, codes: string[]) =>
    inMainSite(async () => {
      for (const code of codes) {
        expect(await ledger.verifyLedgerIntegrity(itemId, ids[code])).toBe(
          true,
        );
      }
    });

  it('1: 2 units bin A-1 to A-2 return the new totals and keep the ledger consistent', async () => {
    const part = await article({ 'A-1': 5 });

    const result = await call(seeded, 'TransferArticle', {
      ArticleNumber: part.sku,
      FromStorageCode: 'A-1',
      ToStorageCode: 'A-2',
      Quantity: '2',
    });

    expect(result['StatusCode']).toBe('0');
    expect(result['Article'].Number).toBe(part.sku);
    expect(storages(result).map((s) => [s['Code'], s['Quantity']])).toEqual([
      ['A-1', '3.000'],
      ['A-2', '2.000'],
    ]);
    expect(result['Article'].AvailableQuantity).toBe('5.000');
    await ledgerIsConsistent(part.id, ['A-1', 'A-2']);
  });

  it('1b: SetAsDefault makes the target the default bin', async () => {
    const part = await article({ 'A-1': 4 });

    await call(seeded, 'TransferArticle', {
      ArticleNumber: part.sku,
      FromStorageCode: 'A-1',
      ToStorageCode: 'A-2',
      Quantity: '1',
      SetAsDefault: 'true',
    });

    expect(await defaultBin(part.id)).toBe(ids['A-2']);
  });

  it('2: ToStorageLocation of another warehouse of the same site posts the move', async () => {
    const part = await article({ 'A-1': 5 });

    const result = await call(seeded, 'TransferArticle', {
      ArticleNumber: part.sku,
      FromStorageCode: 'A-1',
      ToStorageCode: 'A-3',
      ToStorageLocation: 'ACCESSORIES',
      Quantity: '2',
    });

    expect(result['StatusCode']).toBe('0');
    expect(await onHand(part.id, 'A-1')).toBe(3);
    expect(await onHand(part.id, 'A-3')).toBe(2);
    await ledgerIsConsistent(part.id, ['A-1', 'A-3']);
  });

  it('2b: a bin of another warehouse without ToStorageLocation is a type-4 error', async () => {
    const part = await article({ 'A-1': 5 });

    const result = await call(seeded, 'TransferArticle', {
      ArticleNumber: part.sku,
      FromStorageCode: 'A-1',
      ToStorageCode: 'A-3',
      Quantity: '2',
    });

    expect(result['StatusCode']).toBe('A40101');
    expect(await onHand(part.id, 'A-1')).toBe(5);
  });

  it('3: ToStorageLocation of another site is A20103, nothing moves and no StockTransfer exists', async () => {
    const part = await article({ 'A-1': 5 });
    const transfersBefore = await tp().stockTransfer.count();
    const transactionsBefore = await tp().inventoryTransaction.count({
      where: { item_id: part.id },
    });

    const result = await call(seeded, 'TransferArticle', {
      ArticleNumber: part.sku,
      FromStorageCode: 'A-1',
      ToStorageCode: 'B-1',
      ToStorageLocation: 'BRANCH',
      Quantity: '2',
    });

    expect(result['StatusCode']).toBe('A20103');
    expect(result['DisplayMessage']).not.toBe('');
    expect(result['Article']).toBeUndefined();
    expect(await onHand(part.id, 'A-1')).toBe(5);
    expect(await tp().stockTransfer.count()).toBe(transfersBefore);
    expect(
      await tp().inventoryTransaction.count({ where: { item_id: part.id } }),
    ).toBe(transactionsBefore);
  });

  it('3b: another legal entity is a generic type-2 error and nothing moves', async () => {
    const part = await article({ 'A-1': 5 });

    const result = await call(seeded, 'TransferArticle', {
      ArticleNumber: part.sku,
      FromStorageCode: 'A-1',
      ToStorageCode: 'C-1',
      ToStorageLocation: 'OTHERGMBH',
      Quantity: '2',
    });

    expect(result['StatusCode']).toBe('A20101');
    expect(await onHand(part.id, 'A-1')).toBe(5);
  });

  it('4: moving reserved stock is a type-2 error and nothing moves', async () => {
    const part = await article({ 'A-1': 5 }, 4);

    const result = await call(seeded, 'TransferArticle', {
      ArticleNumber: part.sku,
      FromStorageCode: 'A-1',
      ToStorageCode: 'A-2',
      Quantity: '2',
    });

    expect(result['StatusCode']).toBe('A20101');
    expect(await onHand(part.id, 'A-1')).toBe(5);
    expect(await onHand(part.id, 'A-2')).toBe(0);
    await ledgerIsConsistent(part.id, ['A-1']);
  });

  it('answers type-1 errors for a missing or invalid quantity', async () => {
    const part = await article({ 'A-1': 5 });
    for (const Quantity of [undefined, '0', 'abc']) {
      const result = await call(seeded, 'TransferArticle', {
        ArticleNumber: part.sku,
        FromStorageCode: 'A-1',
        ToStorageCode: 'A-2',
        ...(Quantity === undefined ? {} : { Quantity }),
      });
      expect(result['StatusCode']).toBe('A10101');
    }
    expect(await onHand(part.id, 'A-1')).toBe(5);
  });

  it('UpdateStorageForArticle sets the default bin and returns the article', async () => {
    const part = await article({ 'A-1': 1 });

    const result = await call(seeded, 'UpdateStorageForArticle', {
      ArticleNumber: part.sku,
      StorageCode: 'A-2',
    });

    expect(result['StatusCode']).toBe('0');
    expect(result['Article'].Number).toBe(part.sku);
    expect(await defaultBin(part.id)).toBe(ids['A-2']);
  });

  it('5: RemoveArticleFromStorage on a bin with stock is a type-2 error, the default and the stock stay', async () => {
    const part = await article({ 'A-1': 3 });
    await call(seeded, 'UpdateStorageForArticle', {
      ArticleNumber: part.sku,
      StorageCode: 'A-1',
    });

    const result = await call(seeded, 'RemoveArticleFromStorage', {
      ArticleNumber: part.sku,
      StorageCode: 'A-1',
    });

    expect(result['StatusCode']).toBe('A20101');
    expect(await defaultBin(part.id)).toBe(ids['A-1']);
    expect(await onHand(part.id, 'A-1')).toBe(3);

    const assignment = await call(
      seeded,
      'RemoveStorageAssignmentFromArticle',
      {
        ArticleNumber: part.sku,
        StorageCode: 'A-1',
      },
    );
    expect(assignment['StatusCode']).toBe('A20101');
    expect(await defaultBin(part.id)).toBe(ids['A-1']);
    expect(await onHand(part.id, 'A-1')).toBe(3);
  });

  it('both remove operations clear the default of an empty bin and never touch stock', async () => {
    const part = await article({ 'A-1': 3 });
    for (const operation of [
      'RemoveStorageAssignmentFromArticle',
      'RemoveArticleFromStorage',
    ] as const) {
      await call(seeded, 'UpdateStorageForArticle', {
        ArticleNumber: part.sku,
        StorageCode: 'A-2',
      });
      expect(await defaultBin(part.id)).toBe(ids['A-2']);

      const result = await call(seeded, operation, {
        ArticleNumber: part.sku,
        StorageCode: 'A-2',
      });

      expect(result['StatusCode']).toBe('0');
      expect(await defaultBin(part.id)).toBeNull();
    }
    expect(await onHand(part.id, 'A-1')).toBe(3);
    await ledgerIsConsistent(part.id, ['A-1', 'A-2']);
  });

  it('6: a linked user without stock.move gets a type-3 error and nothing moves', async () => {
    const tech = await seedIntegration(['ARTICLE_STORAGE_INFO'], 'TECH');
    const part = await article({ 'A-1': 5 });

    const result = await call(tech, 'TransferArticle', {
      ArticleNumber: part.sku,
      FromStorageCode: 'A-1',
      ToStorageCode: 'A-2',
      Quantity: '2',
    });

    expect(result['StatusCode']).toBe('A30904');
    expect(result['Article']).toBeUndefined();
    expect(await onHand(part.id, 'A-1')).toBe(5);
    expect(await onHand(part.id, 'A-2')).toBe(0);
  });

  it('module ARTICLE_STORAGE_INFO off is a type-3 error for all four operations', async () => {
    const off = await seedIntegration(['INVENTORY'], 'SALES');
    const part = await article({ 'A-1': 5 });
    const base = { ArticleNumber: part.sku, StorageCode: 'A-1' };

    // Sequential: concurrent first calls of a fresh integration race on opening its rate window.
    const results = [
      await call(off, 'TransferArticle', {
        ArticleNumber: part.sku,
        FromStorageCode: 'A-1',
        ToStorageCode: 'A-2',
        Quantity: '2',
      }),
      await call(off, 'UpdateStorageForArticle', base),
      await call(off, 'RemoveStorageAssignmentFromArticle', base),
      await call(off, 'RemoveArticleFromStorage', base),
    ];

    expect(results.map((r) => r['StatusCode'])).toEqual([
      'A30903',
      'A30903',
      'A30903',
      'A30903',
    ]);
    expect(await onHand(part.id, 'A-1')).toBe(5);
  });
});
