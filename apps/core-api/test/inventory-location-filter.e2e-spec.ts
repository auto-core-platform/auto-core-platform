import { INestApplication } from '@nestjs/common';
import { LocationType, Prisma } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Inventory location filter (e2e, AUT-1440)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let authToken: string;
  let tenantId: string;
  let warehouseId: string;
  let otherWarehouseId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get<PrismaService>(PrismaService);
    const testTenant = await createTestTenant(basePrisma);
    tenantId = testTenant.tenantId;
    const prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), testTenant);
    const site = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId },
      select: { id: true },
    });

    const makeLocation = (
      code: string,
      name: string,
      type: LocationType,
      parent_id?: string,
    ) =>
      prisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: site.id,
          code,
          name,
          type,
          parent_id,
        },
      });
    const warehouse = await makeLocation('WH-A', 'Lager A', LocationType.warehouse);
    const bin = await makeLocation('WH-A-01', 'Regal A, Fach 01', LocationType.bin, warehouse.id);
    const other = await makeLocation('WH-B', 'Lager B', LocationType.warehouse);
    const otherBin = await makeLocation('WH-B-01', 'Regal B, Fach 01', LocationType.bin, other.id);
    warehouseId = warehouse.id;
    otherWarehouseId = other.id;

    const stockItem = async (sku: string, locationId: string) => {
      const item = await prisma.catalogItem.create({
        data: {
          tenant_id: tenantId,
          sku,
          name: `Part ${sku}`,
          retail_price: new Prisma.Decimal(10),
        },
      });
      await prisma.inventoryStock.create({
        data: {
          tenant_id: tenantId,
          site_id: site.id,
          catalog_item_id: item.id,
          location_id: locationId,
          quantity_on_hand: new Prisma.Decimal(5),
        },
      });
    };
    await stockItem('LF-ON-BIN', bin.id);
    await stockItem('LF-ON-WAREHOUSE', warehouse.id);
    await stockItem('LF-OTHER', otherBin.id);
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  });

  const skusFor = async (locationId: string) => {
    const res = await request(app.getHttpServer())
      .get('/api/inventory')
      .query({ location: locationId, pageSize: 50 })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    return (res.body.data as { sku: string }[]).map((row) => row.sku).sort();
  };

  it('finds stock on a bin of the warehouse and stock directly on the warehouse', async () => {
    expect(await skusFor(warehouseId)).toEqual(['LF-ON-BIN', 'LF-ON-WAREHOUSE']);
  });

  it('does not leak stock of another warehouse', async () => {
    expect(await skusFor(otherWarehouseId)).toEqual(['LF-OTHER']);
  });

  it('returns an empty list for an unknown location id', async () => {
    expect(await skusFor('99999999-9999-4999-8999-999999999999')).toEqual([]);
  });
});
