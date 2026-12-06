import { ConflictException, INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Test, TestingModule } from '@nestjs/testing';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { AtpService } from '../src/inventory/atp.service.js';
import { StockMoveService } from '../src/inventory/stock-move.service.js';
import { processSaleInventoryDeduction } from '../src/sales/helpers/invoice-inventory.helpers.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Sales multi-stock concurrency (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let atpService: AtpService;
  let stockMoveService: StockMoveService;
  let tenant: TestTenantResult;
  let tenantPrisma: PrismaService;
  let siteId: string;
  let catalogItemIds: [string, string];
  let stockIds: [string, string];

  beforeAll(async () => {
    jest.setTimeout(15000);
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    basePrisma = app.get(PrismaService);
    atpService = app.get(AtpService);
    stockMoveService = app.get(StockMoveService);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(basePrisma, 'sales-concurrency');
    tenantPrisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    const site = await tenantPrisma.site.findFirstOrThrow({
      where: { code: 'MAIN' },
    });
    siteId = site.id;

    const [firstItem, secondItem] = await Promise.all([
      tenantPrisma.catalogItem.create({
        data: {
          tenant_id: tenant.tenantId,
          sku: `SALES-A-${Date.now()}`,
          name: 'Sales part A',
          retail_price: 20,
        },
      }),
      tenantPrisma.catalogItem.create({
        data: {
          tenant_id: tenant.tenantId,
          sku: `SALES-B-${Date.now()}`,
          name: 'Sales part B',
          retail_price: 30,
        },
      }),
    ]);
    catalogItemIds = [firstItem.id, secondItem.id];

    const [firstLocation, secondLocation] = await Promise.all([
      tenantPrisma.storageLocation.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          code: `SALES-BIN-A-${Date.now()}`,
          name: 'Sales bin A',
          type: 'bin',
        },
      }),
      tenantPrisma.storageLocation.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          code: `SALES-BIN-B-${Date.now()}`,
          name: 'Sales bin B',
          type: 'bin',
        },
      }),
    ]);

    const [firstStock, secondStock] = await Promise.all([
      tenantPrisma.inventoryStock.create({
        data: {
          tenant_id: tenant.tenantId,
          catalog_item_id: firstItem.id,
          site_id: siteId,
          location_id: firstLocation.id,
          quantity_on_hand: 1,
        },
      }),
      tenantPrisma.inventoryStock.create({
        data: {
          tenant_id: tenant.tenantId,
          catalog_item_id: secondItem.id,
          site_id: siteId,
          location_id: secondLocation.id,
          quantity_on_hand: 1,
        },
      }),
    ]);
    stockIds = [firstStock.id, secondStock.id];
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
  });

  afterAll(async () => {
    await teardownTestApp(app, basePrisma);
  });

  it('avoids deadlock when concurrent sales contend for multiple stock rows', async () => {
    const invoiceItems = catalogItemIds.map((catalogItemId) => ({
      catalog_item_id: catalogItemId,
      description: catalogItemId,
      quantity: new Prisma.Decimal('1'),
    }));

    const runSale = (invoiceNumber: string) =>
      runWithTenantContext(tenant.tenantId, () =>
        basePrisma.$transaction(
          (tx) =>
            processSaleInventoryDeduction({
              tx,
              tenantId: tenant.tenantId,
              siteId,
              invoiceItems: invoiceItems as never,
              invoiceNumber,
              atpService,
            }),
          { maxWait: 1000, timeout: 5000 },
        ),
      );

    const outcomes = await Promise.allSettled([
      runSale('RE-CONCURRENCY-A'),
      runSale('RE-CONCURRENCY-B'),
    ]);

    expect(
      outcomes.filter((outcome) => outcome.status === 'fulfilled'),
    ).toHaveLength(1);
    const rejected = outcomes.find((outcome) => outcome.status === 'rejected');
    expect(rejected).toMatchObject({
      status: 'rejected',
      reason: expect.any(ConflictException),
    });

    const stocks = await tenantPrisma.inventoryStock.findMany({
      where: { id: { in: stockIds } },
      orderBy: { id: 'asc' },
    });
    expect(stocks.map((stock) => stock.quantity_on_hand)).toEqual([
      new Prisma.Decimal('0'),
      new Prisma.Decimal('0'),
    ]);

    const ledgerCount = await tenantPrisma.inventoryTransaction.count({});
    expect(ledgerCount).toBe(2);
  });

  it('consumes a pick once when two invoices of the order run concurrently (AUT-1204)', async () => {
    const customer = await tenantPrisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Max',
        last_name: 'Mustermann',
        type: 'PRIVATE',
      },
    });
    const kom = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        code: 'KOM',
        name: 'Kommissionierplatz',
        type: 'bin',
        is_system: true,
      },
    });
    const source = await tenantPrisma.inventoryStock.findFirstOrThrow({
      where: { id: stockIds[0] },
    });
    const komStock = await tenantPrisma.inventoryStock.create({
      data: {
        tenant_id: tenant.tenantId,
        catalog_item_id: catalogItemIds[0],
        site_id: siteId,
        location_id: kom.id,
        quantity_on_hand: 1,
        quantity_reserved: 1,
      },
    });
    await tenantPrisma.inventoryStock.update({
      where: { id: source.id },
      data: { quantity_on_hand: 0 },
    });
    const order = await tenantPrisma.salesOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: `SO-CONC-${Date.now()}`,
        customer_id: customer.id,
        total_amount: 20,
        items: {
          create: {
            tenant_id: tenant.tenantId,
            catalog_item_id: catalogItemIds[0],
            description: 'Picked part',
            quantity: 1,
            unit_price: 20,
            total: 20,
          },
        },
      },
      include: { items: true },
    });
    await tenantPrisma.salesOrderItemPick.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        sales_order_item_id: order.items[0].id,
        catalog_item_id: catalogItemIds[0],
        source_location_id: source.location_id,
        pick_location_id: kom.id,
        quantity: 1,
      },
    });
    const invoiceItems = [
      {
        id: 'item-1',
        catalog_item_id: catalogItemIds[0],
        description: 'Picked part',
        quantity: new Prisma.Decimal('1'),
      },
    ];

    const runSale = (invoiceNumber: string) =>
      runWithTenantContext(tenant.tenantId, () =>
        basePrisma.$transaction(
          (tx) =>
            processSaleInventoryDeduction({
              tx,
              tenantId: tenant.tenantId,
              siteId,
              invoiceItems: invoiceItems as never,
              invoiceNumber,
              atpService,
              stockMoveService,
              salesOrderId: order.id,
            }),
          { maxWait: 1000, timeout: 5000 },
        ),
      );

    const outcomes = await Promise.allSettled([
      runSale('RE-PICK-A'),
      runSale('RE-PICK-B'),
    ]);

    expect(
      outcomes.filter((outcome) => outcome.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      outcomes.find((outcome) => outcome.status === 'rejected'),
    ).toMatchObject({ reason: expect.any(ConflictException) });
    const after = await tenantPrisma.inventoryStock.findFirstOrThrow({
      where: { id: komStock.id },
    });
    expect(after.quantity_on_hand).toEqual(new Prisma.Decimal('0'));
    expect(after.quantity_reserved).toEqual(new Prisma.Decimal('0'));
    const issues = await tenantPrisma.inventoryTransaction.findMany({
      where: { type: 'SALE_ISSUE', item_id: catalogItemIds[0] },
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].location_id).toBe(kom.id);
  });
});
