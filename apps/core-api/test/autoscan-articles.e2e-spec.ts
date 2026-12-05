import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { XMLParser } from 'fast-xml-parser';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import {
  createScannerCredentials,
  hashScannerCredentials,
  type ScannerCredentials,
} from '../src/integrations/autoscan/scanner-credentials.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resolveApiKeyPepper } from '../src/public-api/api-keys/api-key-pepper.js';
import { SiteService } from '../src/site/site.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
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

const URL = '/api/integrations/autoscan/soap';
const NS = 'http://autoscan.cssteam.at';
const parser = new XMLParser({ removeNSPrefix: true, parseTagValue: false });

type Seeded = {
  integrationId: string;
  credentials: ScannerCredentials;
  installationId: string;
  userId: string;
};

const asList = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

describe('autoscan GetArticles and GetStorageInfo (e2e, AUT-1186)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let mainSiteId: string;
  let siteBId: string;
  let seeded: Seeded;
  const ids: Record<string, string> = {};

  const tp = () => createTenantAwarePrisma(prisma, tenant.tenantId);

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'autoscan-articles');
    mainSiteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    const legalEntity = await tp().legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });
    const siteService = app.get(SiteService);
    const siteB = await runWithTenantContext(tenant.tenantId, () =>
      siteService.createSite({
        legalEntityId: legalEntity.id,
        code: 'ASB',
        name: 'Site B',
      }),
    );
    siteBId = siteB.id;
    await seedStock();
    seeded = await seedIntegration(['ARTICLE_STORAGE_INFO'], 'SALES');
    await seedReservation();
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  const location = (
    siteId: string,
    code: string,
    type: 'warehouse' | 'bin' | 'staging_tote' | 'customer_storage',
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

  const item = (sku: string, extra: Record<string, unknown> = {}) =>
    tp().catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku,
        name: `Part ${sku}`,
        cost_price: 5,
        retail_price: 9,
        ...extra,
      },
    });

  const stock = (
    itemId: string,
    siteId: string,
    locationId: string,
    onHand: number,
    reserved = 0,
  ) =>
    tp().inventoryStock.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        catalog_item_id: itemId,
        location_id: locationId,
        quantity_on_hand: onHand,
        quantity_reserved: reserved,
      },
    });

  async function seedStock() {
    const wh1 = await location(mainSiteId, 'WH-1', 'warehouse');
    const wh2 = await location(mainSiteId, 'WH-2', 'warehouse');
    const bin1 = await location(mainSiteId, 'A-1', 'bin', wh1.id);
    const bin2 = await location(mainSiteId, 'A-2', 'bin', wh1.id);
    const otherWarehouseBin = await location(mainSiteId, 'A-3', 'bin', wh2.id);
    const siteBBin = await location(siteBId, 'B-1', 'bin');
    ids['wh1'] = wh1.id;
    ids['wh2'] = wh2.id;

    const brake = await item('AS1D-BRAKE', {
      ean: '4012345678901',
      oem_numbers: ['OEM-SHARED', 'OEM-BRAKE'],
    });
    const twin = await item('AS1D-TWIN', { oem_numbers: ['OEM-SHARED'] });
    const successor = await item('AS1D-NEW');
    await item('AS1D-OLD', {
      oem_numbers: ['OEM-OLD'],
      superseded_by_id: successor.id,
    });
    ids['brake'] = brake.id;
    ids['twin'] = twin.id;
    ids['successor'] = successor.id;

    await stock(brake.id, mainSiteId, bin1.id, 5, 2);
    await stock(brake.id, mainSiteId, bin2.id, 1.2345);
    await stock(brake.id, mainSiteId, otherWarehouseBin.id, 7);
    await stock(brake.id, siteBId, siteBBin.id, 9);
    await stock(twin.id, mainSiteId, bin2.id, 3);
    await stock(successor.id, mainSiteId, bin1.id, 4);
  }

  async function seedReservation() {
    const stamp = randomUUID().slice(0, 8);
    const customer = await tp().customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Max',
        last_name: 'Mustermann',
        type: 'PRIVATE',
      },
    });
    const vehicle = await tp().vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        vin: `VIN-${randomUUID()}`,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        customer_id: customer.id,
      },
    });
    const token = createTestAuthToken(app.get(AuthService), tenant);
    const order = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        customerId: customer.id,
        vehicleId: vehicle.id,
        odometer: 1000,
        fuelLevel: 50,
        notes: `AS-1d ${stamp}`,
      })
      .expect(201);
    const task = await request(app.getHttpServer())
      .post(`/api/workshop/orders/${order.body.id as string}/tasks`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Brakes' })
      .expect(201);
    await tp().workshopOrder.update({
      where: { id: order.body.id as string },
      data: { site_id: mainSiteId },
    });
    ids['orderNumber'] = order.body.order_number as string;
    const line = await tp().workshopTaskLineItem.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_id: task.body.id as string,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        item_no: 'AS1D-BRAKE',
        description: 'Brake pad',
        quantity: 2,
        unit_price: 9,
        catalog_item_id: ids['brake'],
      },
    });
    await tp().partsReservation.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_line_item_id: line.id,
        quantity: 2,
        kind: 'ON_HAND',
        status: 'OPEN',
      },
    });
  }

  async function seedIntegration(
    modules: string[],
    role: 'SALES' | 'TECH',
    storageCode = 'PARTS',
  ): Promise<Seeded> {
    const credentials = createScannerCredentials(tenant.tenantId);
    const integrationId = randomUUID();
    const digests = await hashScannerCredentials(
      integrationId,
      credentials,
      resolveApiKeyPepper()!,
    );
    await tp().scannerIntegration.create({
      data: {
        id: integrationId,
        tenant_id: tenant.tenantId,
        name: 'AS-1d',
        basic_username: credentials.basicUsername,
        access_key_hash: digests.accessKeyHash,
        token_hash: digests.tokenHash,
        hash_version: digests.hashVersion,
        enabled_modules: modules,
      },
    });
    const installationId = randomUUID();
    const installation = await tp().scannerInstallation.create({
      data: {
        tenant_id: tenant.tenantId,
        integration_id: integrationId,
        installation_id: installationId,
      },
    });
    await tp().scannerStorageMapping.create({
      data: {
        tenant_id: tenant.tenantId,
        scanner_installation_id: installation.id,
        storage_code: storageCode,
        site_id: mainSiteId,
        warehouse_location_id: ids['wh1'],
      },
    });
    const scannerUserId = randomUUID();
    const user = await prisma.user.create({
      data: {
        firebaseUid: `e2e-as1d-${scannerUserId}`,
        email: `as1d-${scannerUserId}@example.com`,
        active_tenant_id: tenant.tenantId,
        memberships: { create: { tenant_id: tenant.tenantId, role } },
      },
      select: { id: true },
    });
    await tp().siteMembership.create({
      data: {
        tenant_id: tenant.tenantId,
        user_id: user.id,
        site_id: mainSiteId,
      },
    });
    await tp().scannerUserLink.create({
      data: {
        tenant_id: tenant.tenantId,
        integration_id: integrationId,
        scanner_user_id: scannerUserId,
        user_id: user.id,
      },
    });
    return {
      integrationId,
      credentials,
      installationId,
      userId: scannerUserId,
    };
  }

  async function call(
    s: Seeded,
    operation: 'GetArticles' | 'GetStorageInfo',
    fields: Record<string, string>,
  ) {
    const body =
      `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>` +
      `<${operation} xmlns="${NS}"><request>` +
      `<AuthenticationToken>${s.credentials.authenticationToken}</AuthenticationToken>` +
      `<InstallationId>${s.installationId}</InstallationId>` +
      `<UserId>${s.userId}</UserId>` +
      `<StorageLocation>PARTS</StorageLocation>` +
      Object.entries(fields)
        .map(([k, v]) => `<${k}>${v}</${k}>`)
        .join('') +
      `</request></${operation}></soap:Body></soap:Envelope>`;
    const basic = Buffer.from(
      `${s.credentials.basicUsername}:${s.credentials.accessKey}`,
    ).toString('base64');
    const res = await request(app.getHttpServer())
      .post(URL)
      .set('Authorization', `Basic ${basic}`)
      .set('Content-Type', 'text/xml; charset=utf-8')
      .set('SOAPAction', `"${NS}/${operation}"`)
      .send(body)
      .expect(200);
    const parsed = parser.parse(res.text) as {
      Envelope: { Body: Record<string, Record<string, any>> };
    };
    return parsed.Envelope.Body[`${operation}Response`][
      `${operation}Result`
    ] as Record<string, any>;
  }

  const articles = (result: Record<string, any>) =>
    asList<Record<string, any>>(result['Articles']?.Article);
  const storages = (article: Record<string, any>) =>
    asList<Record<string, any>>(article['ActualStorages']?.ActualStorage);

  it('1: an EAN returns the article with bins of the request warehouse only', async () => {
    const result = await call(seeded, 'GetArticles', {
      Barcode: '4012345678901',
    });

    expect(result['StatusCode']).toBe('0');
    const [article] = articles(result);
    expect(article.Number).toBe('AS1D-BRAKE');
    expect(storages(article).map((s) => s['StorageCode'])).toEqual([
      'A-1',
      'A-2',
    ]);
    // 5 + 1.2345 on hand, 2 reserved: bins of the other warehouse (7) and site B (9) are not counted.
    expect(article.AvailableQuantity).toBe('4.235');
    expect(article.Unit).toBe('pcs');
    expect(JSON.stringify(result)).not.toContain('B-1');
    expect(JSON.stringify(result)).not.toContain('A-3');
  });

  it('1b: the sku and an OEM number find the article, codes list ean, oem and sku', async () => {
    const bySku = await call(seeded, 'GetArticles', { Barcode: 'AS1D-BRAKE' });
    const [article] = articles(bySku);
    expect(
      asList<Record<string, any>>(article.Codes.Code).map((c) => c['Value']),
    ).toEqual(['4012345678901', 'OEM-SHARED', 'OEM-BRAKE', 'AS1D-BRAKE']);

    const byOem = await call(seeded, 'GetArticles', { Barcode: 'OEM-BRAKE' });
    expect(articles(byOem).map((a) => a['Number'])).toEqual(['AS1D-BRAKE']);
  });

  it('2: an OEM number of two articles returns both', async () => {
    const result = await call(seeded, 'GetArticles', {
      Barcode: 'OEM-SHARED',
    });

    expect(articles(result).map((a) => a['Number'])).toEqual([
      'AS1D-BRAKE',
      'AS1D-TWIN',
    ]);
  });

  it('3: a superseded number returns the successor', async () => {
    const result = await call(seeded, 'GetArticles', { Barcode: 'OEM-OLD' });

    expect(articles(result).map((a) => a['Number'])).toEqual(['AS1D-NEW']);
  });

  it('4: 5 on hand and 2 reserved is Quantity 5 and TransferableQuantity 3', async () => {
    const result = await call(seeded, 'GetArticles', {
      Barcode: 'AS1D-BRAKE',
    });

    const [article] = articles(result);
    expect(storages(article)[0]).toMatchObject({
      StorageCode: 'A-1',
      Quantity: '5.000',
      TransferableQuantity: '3.000',
    });
    expect(storages(article)[1]).toMatchObject({
      Quantity: '1.235',
      TransferableQuantity: '1.235',
    });
  });

  it('shows open workshop reservations with the W: number and customer name', async () => {
    const result = await call(seeded, 'GetArticles', {
      Barcode: 'AS1D-BRAKE',
    });

    const [article] = articles(result);
    expect(
      article.CustomerOrderReservations.CustomerOrderReservation,
    ).toMatchObject({
      CustomerOrderNumber: `W:${ids['orderNumber']}`,
      CustomerName: 'Max Mustermann',
      Quantity: '2.000',
    });
  });

  it('answers a type-4 error for an unknown barcode and a type-1 error for an empty one', async () => {
    const unknown = await call(seeded, 'GetArticles', { Barcode: 'NOPE' });
    expect(unknown['StatusCode']).toBe('A40101');
    const empty = await call(seeded, 'GetArticles', {});
    expect(empty['StatusCode']).toBe('A10101');
  });

  it('GetStorageInfo lists every article with on-hand stock in the bin', async () => {
    const result = await call(seeded, 'GetStorageInfo', { StorageCode: 'A-2' });

    expect(result['StatusCode']).toBe('0');
    expect(result['StorageCode']).toBe('A-2');
    const rows = asList<Record<string, any>>(result['Articles']?.ArticleStock);
    expect(rows.map((r) => r['Article'].Number)).toEqual([
      'AS1D-BRAKE',
      'AS1D-TWIN',
    ]);
    expect(rows[0]).toMatchObject({
      Quantity: '1.235',
      TransferableQuantity: '1.235',
    });
  });

  it('5: GetStorageInfo for a bin of another site or warehouse is a type-4 error', async () => {
    const otherSite = await call(seeded, 'GetStorageInfo', {
      StorageCode: 'B-1',
    });
    expect(otherSite['StatusCode']).toBe('A40101');
    expect(JSON.stringify(otherSite)).not.toContain('AS1D');

    const otherWarehouse = await call(seeded, 'GetStorageInfo', {
      StorageCode: 'A-3',
    });
    expect(otherWarehouse['StatusCode']).toBe('A40101');
  });

  it('6: a linked user without stock.read gets a type-3 error', async () => {
    const tech = await seedIntegration(['ARTICLE_STORAGE_INFO'], 'TECH');
    const result = await call(tech, 'GetArticles', { Barcode: 'AS1D-BRAKE' });

    expect(result['StatusCode']).toBe('A30904');
    expect(result['Articles']).toBeUndefined();
  });

  it('module ARTICLE_STORAGE_INFO off is a type-3 error for both operations', async () => {
    const off = await seedIntegration(['INVENTORY'], 'SALES');
    const articlesResult = await call(off, 'GetArticles', {
      Barcode: 'AS1D-BRAKE',
    });
    const storageResult = await call(off, 'GetStorageInfo', {
      StorageCode: 'A-1',
    });

    expect(articlesResult['StatusCode']).toBe('A30903');
    expect(storageResult['StatusCode']).toBe('A30903');
  });

  it('is read only: no ledger or stock row changes', async () => {
    const before = {
      ledger: await tp().inventoryTransaction.count(),
      stock: await tp().inventoryStock.findMany({
        orderBy: { id: 'asc' },
        select: { id: true, quantity_on_hand: true, quantity_reserved: true },
      }),
    };
    await call(seeded, 'GetArticles', { Barcode: 'AS1D-BRAKE' });
    await call(seeded, 'GetStorageInfo', { StorageCode: 'A-1' });

    expect(await tp().inventoryTransaction.count()).toBe(before.ledger);
    expect(
      await tp().inventoryStock.findMany({
        orderBy: { id: 'asc' },
        select: { id: true, quantity_on_hand: true, quantity_reserved: true },
      }),
    ).toEqual(before.stock);
  });
});
