import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { seedLabor } from '../src/prisma/fixtures/labor.fixture.js';

type CatalogSearchLaborItem = { id: string; categoryName: string | null };

const PREFIX = 'e2e-catalog-';

describe('Catalog Module (e2e)', () => {
  let app: INestApplication;
  let authToken: string;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;

  beforeAll(async () => {
    app = await createE2eApp();

    basePrisma = app.get<PrismaService>(PrismaService);

    const testTenant = await createTestTenant(basePrisma);
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, testTenant.tenantId);
    authToken = createTestAuthToken(app.get(AuthService), testTenant);

    await prisma.laborFitment.deleteMany({
      where: { labor_operation: { code: { startsWith: PREFIX } } },
    });
    await prisma.laborOperation.deleteMany({
      where: { code: { startsWith: PREFIX } },
    });
    await prisma.laborCategory.deleteMany({
      where: { name: { startsWith: PREFIX } },
    });
  });

  afterAll(async () => {
    await prisma.laborFitment.deleteMany({
      where: { labor_operation: { code: { startsWith: PREFIX } } },
    });
    await prisma.laborOperation.deleteMany({
      where: { code: { startsWith: PREFIX } },
    });
    await prisma.laborCategory.deleteMany({
      where: { name: { startsWith: PREFIX } },
    });
    await teardownTestApp(app, basePrisma);
  });

  it('search endpoint should return categoryName for categorized and uncategorized labor results', async () => {
    const ts = Date.now();
    let vehicleId: string | undefined;
    let customerId: string | undefined;
    let workshopOrderId: string | undefined;
    let categoryId: string | undefined;
    const opIds: string[] = [];

    try {
      const vehicle = await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          vin: `e2e-catalog-${ts}`,
          make: 'Toyota',
          model: 'Corolla',
          year: 2020,
        },
      });
      vehicleId = vehicle.id;

      const customer = await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Catalog',
          last_name: 'Tester',
          email: `e2e-catalog-${ts}@test.com`,
        },
      });
      customerId = customer.id;
      const mainSite = await prisma.site.findFirstOrThrow({
        where: { code: 'MAIN' },
      });

      const workshopOrder = await prisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: mainSite.id,
          customer_id: customerId,
          vehicle_id: vehicleId,
          order_number: `WO-e2e-catalog-${ts}`,
          status: 'INTAKE',
          odometer: 0,
          fuel_level: 50,
        },
      });
      workshopOrderId = workshopOrder.id;

      const category = await prisma.laborCategory.create({
        data: {
          tenant_id: tenantId,
          name: `${PREFIX}Search Category`,
          description: 'Category for catalog search e2e coverage',
        },
      });
      categoryId = category.id;

      const categorizedOp = await prisma.laborOperation.create({
        data: {
          tenant_id: tenantId,
          code: `e2e-catalog-CAT-${ts}`,
          description: 'SearchTerm Categorized Op',
          standard_aw: 1.25,
          hourly_rate: 75.0,
          is_active: true,
          category_id: categoryId,
          fitments: {
            create: {
              make: 'Toyota',
              model: 'Corolla',
              year_from: 2018,
              year_to: 2023,
            },
          },
        },
      });
      opIds.push(categorizedOp.id);

      const uncategorizedOp = await prisma.laborOperation.create({
        data: {
          tenant_id: tenantId,
          code: `e2e-catalog-UNCAT-${ts}`,
          description: 'SearchTerm Uncategorized Op',
          standard_aw: 1.0,
          hourly_rate: 60.0,
          is_active: true,
          fitments: {
            create: {
              make: 'Toyota',
              model: 'Corolla',
              year_from: 2018,
              year_to: 2023,
            },
          },
        },
      });
      opIds.push(uncategorizedOp.id);

      const res = await request(app.getHttpServer())
        .get(
          `/api/catalog/search?q=SearchTerm&workshopOrderId=${workshopOrderId}`,
        )
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      const results = res.body.labor as CatalogSearchLaborItem[];
      expect(
        results.find((op) => op.id === categorizedOp.id)?.categoryName,
      ).toBe(`${PREFIX}Search Category`);
      expect(
        results.find((op) => op.id === uncategorizedOp.id)?.categoryName,
      ).toBeNull();
    } finally {
      if (opIds.length > 0) {
        await prisma.laborFitment.deleteMany({
          where: { labor_operation_id: { in: opIds } },
        });
        await prisma.laborOperation.deleteMany({
          where: { id: { in: opIds } },
        });
      }
      if (categoryId) {
        await prisma.laborCategory.deleteMany({ where: { id: categoryId } });
      }
      if (workshopOrderId) {
        await prisma.workshopOrder.deleteMany({
          where: { id: workshopOrderId },
        });
      }
      if (vehicleId) {
        await prisma.vehicle.deleteMany({ where: { id: vehicleId } });
      }
      if (customerId) {
        await prisma.customer.deleteMany({ where: { id: customerId } });
      }
    }
  });

  // AUT-2466: the seeded (German) labour catalogue answers German search terms.
  it.each([
    ['Brems', 'Bremsbeläge vorne wechseln'],
    ['Ölwechsel', 'Ölwechsel inkl. Ölfilter'],
    ['Bremsbeläge', 'Bremsbeläge hinten wechseln'],
  ])(
    'search for "%s" lists the seeded German labour operation "%s" (AUT-2466)',
    async (term, expectedDescription) => {
      const ts = Date.now();
      const vehicle = await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          vin: `e2e-catalog-de-${ts}`,
          make: 'Toyota',
          model: 'Corolla',
          year: 2020,
        },
      });
      const customer = await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Catalog',
          last_name: 'Tester',
          email: `e2e-catalog-de-${ts}@test.com`,
        },
      });
      const mainSite = await prisma.site.findFirstOrThrow({
        where: { code: 'MAIN' },
      });
      const workshopOrder = await prisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: mainSite.id,
          customer_id: customer.id,
          vehicle_id: vehicle.id,
          order_number: `WO-e2e-catalog-de-${ts}`,
          status: 'INTAKE',
          odometer: 0,
          fuel_level: 50,
        },
      });
      try {
        await seedLabor(prisma, tenantId);

        const res = await request(app.getHttpServer())
          .get(
            `/api/catalog/search?q=${encodeURIComponent(term)}&workshopOrderId=${workshopOrder.id}`,
          )
          .set('Authorization', `Bearer ${authToken}`)
          .expect(200);

        const labor = res.body.labor as Array<{ description: string }>;
        expect(labor.map((op) => op.description)).toContain(
          expectedDescription,
        );

        const categories = await request(app.getHttpServer())
          .get('/api/labor/categories')
          .set('Authorization', `Bearer ${authToken}`)
          .expect(200);
        const names = (categories.body.data as Array<{ name: string }>).map(
          (category) => category.name,
        );
        expect(names).toEqual(
          expect.arrayContaining([
            'Motor',
            'Bremsen',
            'Elektrik',
            'Fahrwerk',
            'Getriebe',
            'Service',
          ]),
        );
      } finally {
        await prisma.laborFitment.deleteMany({
          where: { tenant_id: tenantId },
        });
        await prisma.laborOperation.deleteMany({
          where: { tenant_id: tenantId },
        });
        await prisma.laborCategory.deleteMany({
          where: { tenant_id: tenantId },
        });
        await prisma.workshopOrder.deleteMany({
          where: { id: workshopOrder.id },
        });
        await prisma.vehicle.deleteMany({ where: { id: vehicle.id } });
        await prisma.customer.deleteMany({ where: { id: customer.id } });
      }
    },
  );

  it('search sums stock only for the active site and skips staging totes and transit', async () => {
    const ts = Date.now();
    const sku = `${PREFIX}STK-${ts}`;
    const otherSku = `${PREFIX}OTH-${ts}`;
    const mainSite = await prisma.site.findFirstOrThrow({
      where: { code: 'MAIN' },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        vin: `${PREFIX}stk-${ts}`,
        make: 'Toyota',
        model: 'Corolla',
        year: 2020,
      },
    });
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Catalog',
        last_name: 'Stock',
        email: `${PREFIX}stk-${ts}@test.com`,
      },
    });
    const workshopOrder = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: mainSite.id,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        order_number: `WO-${PREFIX}stk-${ts}`,
        status: 'INTAKE',
        odometer: 0,
        fuel_level: 50,
      },
    });
    const otherSite = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: mainSite.legal_entity_id,
        code: `E2ECAT${ts}`.slice(0, 20),
        name: 'Catalog other site',
        is_active: true,
      },
    });
    const item = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku,
        name: 'Stock Scope Item',
        retail_price: 10,
      },
    });
    const otherItem = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: otherSku,
        name: 'Stock Scope Item',
        retail_price: 10,
      },
    });
    const mkLoc = (
      siteId: string,
      code: string,
      type: 'bin' | 'staging_tote',
    ) =>
      prisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: `${PREFIX}${code}-${ts}`,
          name: code,
          type,
        },
      });
    const binB = await mkLoc(mainSite.id, 'B2', 'bin');
    const binA = await mkLoc(mainSite.id, 'A1', 'bin');
    const tote = await mkLoc(mainSite.id, 'A0TOTE', 'staging_tote');
    const foreignBin = await mkLoc(otherSite.id, 'A00', 'bin');
    const stock = (
      catalogItemId: string,
      siteId: string,
      locationId: string,
      qty: number,
      reserved = 0,
    ) =>
      prisma.inventoryStock.create({
        data: {
          tenant_id: tenantId,
          catalog_item_id: catalogItemId,
          site_id: siteId,
          location_id: locationId,
          quantity_on_hand: qty,
          quantity_reserved: reserved,
        },
      });
    try {
      await stock(item.id, mainSite.id, binB.id, 3);
      await stock(item.id, mainSite.id, binA.id, 2, 2);
      await stock(item.id, mainSite.id, tote.id, 7);
      await stock(item.id, otherSite.id, foreignBin.id, 11);
      await stock(otherItem.id, otherSite.id, foreignBin.id, 5);

      const res = await request(app.getHttpServer())
        .get(
          `/api/catalog/search?q=Stock Scope Item&workshopOrderId=${workshopOrder.id}`,
        )
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      const parts = res.body.parts as Array<{
        catalogItemId: string;
        quantityOnHand: number;
        quantityFree: number;
        binLocation: string | null;
      }>;
      const hit = parts.find((p) => p.catalogItemId === item.id);
      expect(hit?.quantityOnHand).toBe(5);
      expect(hit?.quantityFree).toBe(3);
      expect(hit?.binLocation).toBe(`${PREFIX}A1-${ts}`);
      const other = parts.find((p) => p.catalogItemId === otherItem.id);
      expect(other?.quantityOnHand).toBe(0);
      expect(other?.binLocation).toBeNull();
    } finally {
      const itemIds = [item.id, otherItem.id];
      await prisma.inventoryStock.deleteMany({
        where: { catalog_item_id: { in: itemIds } },
      });
      await prisma.storageLocation.deleteMany({
        where: { id: { in: [binA.id, binB.id, tote.id, foreignBin.id] } },
      });
      await prisma.catalogItem.deleteMany({ where: { id: { in: itemIds } } });
      await prisma.workshopOrder.deleteMany({
        where: { id: workshopOrder.id },
      });
      await prisma.site.deleteMany({ where: { id: otherSite.id } });
      await prisma.vehicle.deleteMany({ where: { id: vehicle.id } });
      await prisma.customer.deleteMany({ where: { id: customer.id } });
    }
  });

  it('search finds a stock article by its number with and without separators like the warehouse list', async () => {
    const ts = Date.now();
    const mainSite = await prisma.site.findFirstOrThrow({
      where: { code: 'MAIN' },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        vin: `${PREFIX}sep-${ts}`,
        make: 'Toyota',
        model: 'Corolla',
        year: 2020,
      },
    });
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Catalog',
        last_name: 'Separator',
        email: `${PREFIX}sep-${ts}@test.com`,
      },
    });
    const workshopOrder = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: mainSite.id,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        order_number: `WO-${PREFIX}sep-${ts}`,
        status: 'INTAKE',
        odometer: 0,
        fuel_level: 50,
      },
    });
    const item = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: '0 986 494 123',
        name: 'Separator brake pads',
        retail_price: 10,
      },
    });
    const skuWithL = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `SEP-L-${ts}`,
        name: 'Separator gasket',
        retail_price: 10,
      },
    });
    const oil = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `SEP-OIL-${ts}`,
        name: 'Motoröl 5W30',
        retail_price: 10,
      },
    });
    const get = (path: string) =>
      request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
    const orderHits = async (term: string) => {
      const res = await get(
        `/api/catalog/search?q=${encodeURIComponent(term)}&workshopOrderId=${workshopOrder.id}`,
      );
      return (res.body.parts as Array<{ catalogItemId: string | null }>).map(
        (part) => part.catalogItemId,
      );
    };
    try {
      for (const term of [
        '0986494123',
        '0 986 494 123',
        '0-986-494-123',
        '0.986.494.123',
        '0/986/494/123',
      ]) {
        expect(await orderHits(term)).toContain(item.id);
        const list = await get(
          `/api/inventory?search=${encodeURIComponent(term)}`,
        );
        const listIds = (list.body.data as Array<{ id: string }>).map(
          (row) => row.id,
        );
        expect(listIds).toContain(item.id);
      }
      expect(await orderHits('0986494999')).not.toContain(item.id);
      // An umlaut is not a separator: "Öl" must not match every SKU with an L.
      const umlautHits = await orderHits('Öl');
      expect(umlautHits).toContain(oil.id);
      expect(umlautHits).not.toContain(skuWithL.id);
    } finally {
      await prisma.catalogItem.deleteMany({
        where: { id: { in: [item.id, skuWithL.id, oil.id] } },
      });
      await prisma.workshopOrder.deleteMany({
        where: { id: workshopOrder.id },
      });
      await prisma.vehicle.deleteMany({ where: { id: vehicle.id } });
      await prisma.customer.deleteMany({ where: { id: customer.id } });
    }
  });
});
