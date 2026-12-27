import { siteDay } from '../src/common/i18n/vienna-date-time.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type CategoryNode = { id: string; name: string; children: CategoryNode[] };
type OperationListItem = { id: string; isActive: boolean; categoryId?: string };
type SearchResultItem = { id: string; categoryName: string | null };

const PREFIX = 'e2e-labor-';

describe('Labor Module (e2e)', () => {
  let app: INestApplication;
  let authToken: string;
  let prisma: PrismaService;
  let tenantId: string;
  let testTenant: TestTenantResult;

  beforeAll(async () => {
    app = await createE2eApp();

    prisma = app.get<PrismaService>(PrismaService);

    testTenant = await createTestTenant(prisma);
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(prisma, testTenant.tenantId);
    authToken = createTestAuthToken(app.get(AuthService), testTenant);

    // Clean up only records created by this suite (scoped by PREFIX)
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
    await teardownTestApp(app, prisma);
  });

  // ── LaborCategory ──────────────────────────────────────────────────────

  describe('LaborCategory CRUD', () => {
    let topLevelCategoryId: string;
    let subCategoryId: string;
    let categoryForDeletionId: string;

    it('should create a top-level category → 201', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/labor/categories')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          name: `${PREFIX}Engine Repair`,
          description: 'Engine-related repairs',
        })
        .expect(201);

      expect(res.body).toMatchObject({
        name: `${PREFIX}Engine Repair`,
        description: 'Engine-related repairs',
        parent_id: null,
        is_active: true,
      });
      expect(res.body.id).toBeDefined();
      topLevelCategoryId = res.body.id;
    });

    it('should create a subcategory with valid parent_id → 201', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/labor/categories')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          name: `${PREFIX}Cylinder Head`,
          description: 'Cylinder head work',
          parent_id: topLevelCategoryId,
        })
        .expect(201);

      expect(res.body).toMatchObject({
        name: `${PREFIX}Cylinder Head`,
        parent_id: topLevelCategoryId,
        is_active: true,
      });
      subCategoryId = res.body.id;
    });

    it('should reject creation with depth > 2 → 400', async () => {
      // subCategoryId already has a parent, so creating a child of it exceeds max depth
      const res = await request(app.getHttpServer())
        .post('/api/labor/categories')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          name: `${PREFIX}Too Deep Category`,
          parent_id: subCategoryId,
        })
        .expect(400);

      expect(res.body.message).toContain('Maximum category depth');
    });

    it('should reject duplicate category name → 409', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/labor/categories')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: `${PREFIX}Engine Repair` })
        .expect(409);

      expect(res.body.message).toContain('already exists');
    });

    it('should update category name → 200', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/labor/categories/${topLevelCategoryId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: `${PREFIX}Engine Repair Updated` })
        .expect(200);

      expect(res.body).toMatchObject({
        name: `${PREFIX}Engine Repair Updated`,
      });
    });

    it('should list categories as tree structure → 200', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/labor/categories')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      expect(res.body).toHaveProperty('data');
      expect(res.body).toHaveProperty('meta');
      expect(Array.isArray(res.body.data)).toBe(true);

      const parent = (res.body.data as CategoryNode[]).find(
        (c) => c.id === topLevelCategoryId,
      );
      expect(parent).toBeDefined();
      expect(Array.isArray(parent!.children)).toBe(true);
      expect(parent!.children.length).toBeGreaterThan(0);
      const child = parent!.children.find((c) => c.id === subCategoryId);
      expect(child).toBeDefined();
    });

    it('should reject deletion of a category that has children → 409', async () => {
      // topLevelCategoryId has subCategoryId as a child
      const res = await request(app.getHttpServer())
        .delete(`/api/labor/categories/${topLevelCategoryId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(409);

      expect(res.body.message).toContain('child');
    });

    it('should reject deletion of a category that has operations → 409', async () => {
      // Create a standalone category and attach an operation to it
      const catRes = await request(app.getHttpServer())
        .post('/api/labor/categories')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: `${PREFIX}Category With Ops` })
        .expect(201);
      const catId = catRes.body.id;

      await request(app.getHttpServer())
        .post('/api/labor/operations')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          code: `${PREFIX}OP-GUARD-001`,
          description: 'Guard test operation',
          standardAw: 1.0,
          hourlyRate: 75.0,
          categoryId: catId,
        })
        .expect(201);

      const res = await request(app.getHttpServer())
        .delete(`/api/labor/categories/${catId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(409);

      expect(res.body.message).toContain('operation');
    });

    it('should delete an empty category → 200', async () => {
      const catRes = await request(app.getHttpServer())
        .post('/api/labor/categories')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: `${PREFIX}Empty Category` })
        .expect(201);
      categoryForDeletionId = catRes.body.id;

      const res = await request(app.getHttpServer())
        .delete(`/api/labor/categories/${categoryForDeletionId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      expect(res.body.id).toBe(categoryForDeletionId);
    });
  });

  // ── LaborOperation ─────────────────────────────────────────────────────

  describe('LaborOperation CRUD', () => {
    let operationId: string;
    let categoryId: string;

    beforeAll(async () => {
      // Create a category to use in operation tests
      const catRes = await request(app.getHttpServer())
        .post('/api/labor/categories')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: `${PREFIX}Transmission` })
        .expect(201);
      categoryId = catRes.body.id;
    });

    it('should create an operation with all fields → 201', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/labor/operations')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          code: `${PREFIX}TR-001`,
          description: 'Transmission overhaul',
          standardAw: 4.5,
          hourlyRate: 85.0,
          internalCost: 50.0,
          categoryId,
          fitments: [
            {
              make: 'Toyota',
              model: 'Camry',
              yearFrom: 2015,
              yearTo: 2022,
              engineCode: '2AR-FE',
            },
          ],
        })
        .expect(201);

      expect(res.body).toMatchObject({
        code: `${PREFIX}TR-001`,
        description: 'Transmission overhaul',
        standardAw: 4.5,
        hourlyRate: 85.0,
        internalCost: 50.0,
        isActive: true,
        categoryId,
      });
      expect(res.body.fitments).toHaveLength(1);
      expect(res.body.fitments[0]).toMatchObject({
        make: 'Toyota',
        model: 'Camry',
        yearFrom: 2015,
        yearTo: 2022,
        engineCode: '2AR-FE',
      });
      operationId = res.body.id;

      const persistedFitments = await prisma.laborFitment.findMany({
        where: { labor_operation_id: operationId },
      });
      expect(persistedFitments).toHaveLength(1);
      expect(persistedFitments[0]).toMatchObject({
        tenant_id: tenantId,
        labor_operation_id: operationId,
      });
    });

    it('should reject duplicate operation code → 409', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/labor/operations')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          code: `${PREFIX}TR-001`,
          description: 'Duplicate code attempt',
          standardAw: 1.0,
          hourlyRate: 50.0,
          categoryId,
        })
        .expect(409);

      expect(res.body.message).toContain('already exists');
    });

    it('should update an operation → 200', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/labor/operations/${operationId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          description: 'Transmission overhaul (updated)',
          hourlyRate: 90.0,
        })
        .expect(200);

      expect(res.body).toMatchObject({
        id: operationId,
        description: 'Transmission overhaul (updated)',
        hourlyRate: 90.0,
      });
    });

    it('should replace fitments when updating operation → 200', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/labor/operations/${operationId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          fitments: [
            { make: 'Honda', model: 'Accord', yearFrom: 2018, yearTo: 2023 },
          ],
        })
        .expect(200);

      expect(res.body.fitments).toHaveLength(1);
      expect(res.body.fitments[0]).toMatchObject({
        make: 'Honda',
        model: 'Accord',
        yearFrom: 2018,
        yearTo: 2023,
        engineCode: null,
      });

      const persistedFitments = await prisma.laborFitment.findMany({
        where: { labor_operation_id: operationId },
      });
      expect(persistedFitments).toHaveLength(1);
      expect(persistedFitments[0]).toMatchObject({
        tenant_id: tenantId,
        labor_operation_id: operationId,
      });
    });

    it('should soft-delete an operation → 200 with isActive = false', async () => {
      const res = await request(app.getHttpServer())
        .delete(`/api/labor/operations/${operationId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      expect(res.body).toMatchObject({ id: operationId, isActive: false });
    });

    it('should list operations filtered by isActive=false → returns soft-deleted', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/labor/operations?isActive=false')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      expect(res.body).toHaveProperty('data');
      expect(res.body).toHaveProperty('meta');
      const found = (res.body.data as OperationListItem[]).find(
        (op) => op.id === operationId,
      );
      expect(found).toBeDefined();
      expect(found!.isActive).toBe(false);
    });

    it('should list operations filtered by isActive=true → excludes soft-deleted', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/labor/operations?isActive=true')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      const found = (res.body.data as OperationListItem[]).find(
        (op) => op.id === operationId,
      );
      expect(found).toBeUndefined();
    });

    it('should list operations filtered by categoryId', async () => {
      // Create an active operation in the category
      const opRes = await request(app.getHttpServer())
        .post('/api/labor/operations')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          code: `${PREFIX}TR-CAT-001`,
          description: 'Category filter test',
          standardAw: 2.0,
          hourlyRate: 75.0,
          categoryId,
        })
        .expect(201);

      const res = await request(app.getHttpServer())
        .get(`/api/labor/operations?categoryId=${categoryId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      expect(res.body.data.length).toBeGreaterThan(0);
      (res.body.data as OperationListItem[]).forEach((op) => {
        expect(op.categoryId).toBe(categoryId);
      });

      // Cleanup
      await prisma.laborOperation.deleteMany({ where: { id: opRes.body.id } });
    });

    it('search endpoint should exclude inactive operations', async () => {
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
            vin: `e2e-labor-SRCH-${ts}`,
            make: 'Toyota',
            model: 'Corolla',
            year: 2020,
          },
        });
        vehicleId = vehicle.id;

        const customer = await prisma.customer.create({
          data: {
            tenant_id: tenantId,
            first_name: 'Labor',
            last_name: 'Tester',
            email: `e2e-labor-${ts}@test.com`,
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
            order_number: `WO-e2e-labor-${ts}`,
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
            description: 'Category for labor search e2e coverage',
          },
        });
        categoryId = category.id;

        const activeOp = await prisma.laborOperation.create({
          data: {
            tenant_id: tenantId,
            code: `e2e-labor-SRCH-ACT-${ts}`,
            description: 'SearchTerm Active Op',
            standard_aw: 1.0,
            hourly_rate: 60.0,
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
        opIds.push(activeOp.id);

        const inactiveOp = await prisma.laborOperation.create({
          data: {
            tenant_id: tenantId,
            code: `e2e-labor-SRCH-INACT-${ts}`,
            description: 'SearchTerm Inactive Op',
            standard_aw: 1.0,
            hourly_rate: 60.0,
            is_active: false,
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
        opIds.push(inactiveOp.id);

        const res = await request(app.getHttpServer())
          .get(
            `/api/labor/search?q=SearchTerm&workshopOrderId=${workshopOrderId}`,
          )
          .set('Authorization', `Bearer ${authToken}`)
          .expect(200);

        const results = res.body.data as SearchResultItem[];
        const ids = results.map((op) => op.id);
        expect(ids).toContain(activeOp.id);
        expect(ids).not.toContain(inactiveOp.id);
        expect(results.find((op) => op.id === activeOp.id)?.categoryName).toBe(
          `${PREFIX}Search Category`,
        );
        expect(results.find((op) => op.id === inactiveOp.id)).toBeUndefined();
      } finally {
        if (opIds.length > 0) {
          await prisma.laborFitment.deleteMany({
            where: { labor_operation_id: { in: opIds } },
          });
          await prisma.laborOperation.deleteMany({
            where: { id: { in: opIds } },
          });
        }
        if (categoryId)
          await prisma.laborCategory.deleteMany({ where: { id: categoryId } });
        if (workshopOrderId)
          await prisma.workshopOrder.deleteMany({
            where: { id: workshopOrderId },
          });
        if (vehicleId)
          await prisma.vehicle.deleteMany({ where: { id: vehicleId } });
        if (customerId)
          await prisma.customer.deleteMany({ where: { id: customerId } });
      }
    });

    it('GET /api/labor/search without workshopOrderId returns 400 (AUT-1024)', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/labor/search?q=Brake')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(400);

      expect(res.body.message).toBe('workshopOrderId is required');
    });

    it('GET /api/labor/search without q returns 400 (AUT-1024)', async () => {
      const res = await request(app.getHttpServer())
        .get(
          '/api/labor/search?workshopOrderId=00000000-0000-0000-0000-000000000000',
        )
        .set('Authorization', `Bearer ${authToken}`)
        .expect(400);

      expect(res.body.message).toBe('q is required');
    });

    it('GET /api/labor/search without permission returns 403 even when params are missing (AUT-1024)', async () => {
      const techBearer = await createMemberBearer(
        app.get<PrismaService>(PrismaService),
        app.get(AuthService),
        testTenant,
        'TECH',
      );

      await request(app.getHttpServer())
        .get('/api/labor/search?q=Brake')
        .set('Authorization', techBearer)
        .expect(403);
    });
  });

  // ── bulk hourly rate (AUT-2143) ─────────────────────────────────────────

  describe('POST /api/labor/operations/bulk-rate', () => {
    const codes = [`${PREFIX}bulk-a`, `${PREFIX}bulk-b`];

    it('previews, applies to active operations only and is 403 for TECH', async () => {
      const created: string[] = [];
      for (const [i, code] of codes.entries()) {
        const res = await request(app.getHttpServer())
          .post('/api/labor/operations')
          .set('Authorization', `Bearer ${authToken}`)
          .send({ code, description: 'Bulk', standardAw: 1, hourlyRate: 95 })
          .expect(201);
        created.push((res.body as { id: string }).id);
        if (i === 1) {
          await request(app.getHttpServer())
            .delete(`/api/labor/operations/${created[i]}`)
            .set('Authorization', `Bearer ${authToken}`)
            .expect(200);
        }
      }
      const body = { hourlyRate: 105, search: `${PREFIX}bulk-` };

      const preview = await request(app.getHttpServer())
        .post('/api/labor/operations/bulk-rate')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ ...body, dryRun: true })
        .expect(201);
      expect(preview.body).toMatchObject({
        count: 1,
        changedCount: 1,
        skippedFixedPriceCount: 0,
        applied: false,
      });
      const untouched = await prisma.laborOperation.findFirstOrThrow({
        where: { id: created[0] },
      });
      expect(Number(untouched.hourly_rate)).toBe(95);

      await request(app.getHttpServer())
        .post('/api/labor/operations/bulk-rate')
        .set('Authorization', `Bearer ${authToken}`)
        .send(body)
        .expect(201);
      const [active, inactive] = await Promise.all(
        created.map((id) =>
          prisma.laborOperation.findFirstOrThrow({ where: { id } }),
        ),
      );
      expect(Number(active.hourly_rate)).toBe(105);
      expect(Number(inactive.hourly_rate)).toBe(95);

      const resolved = await request(app.getHttpServer())
        .get(`/api/labor/operations/${created[0]}/resolved`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect((resolved.body as { hourlyRate: number }).hourlyRate).toBe(105);

      const foreignTenant = await createTestTenant(
        app.get<PrismaService>(PrismaService),
      );
      const techBearer = await createMemberBearer(
        app.get<PrismaService>(PrismaService),
        app.get(AuthService),
        foreignTenant,
        'TECH',
      );
      await request(app.getHttpServer())
        .post('/api/labor/operations/bulk-rate')
        .set('Authorization', techBearer)
        .send(body)
        .expect(403);
    });

    it('AUT-4352: stores a fixed or free price, resolves it and leaves it alone on a rate change', async () => {
      const create = async (suffix: string, fixedPriceNet: number) => {
        const res = await request(app.getHttpServer())
          .post('/api/labor/operations')
          .set('Authorization', `Bearer ${authToken}`)
          .send({
            code: `${PREFIX}fixed-${suffix}`,
            description: 'Fixed',
            standardAw: 0,
            hourlyRate: 95,
            fixedPriceNet,
          })
          .expect(201);
        return (res.body as { id: string }).id;
      };
      const fixedId = await create('price', 49);
      const freeId = await create('free', 0);

      for (const [id, price] of [
        [fixedId, 49],
        [freeId, 0],
      ] as const) {
        const resolved = await request(app.getHttpServer())
          .get(`/api/labor/operations/${id}/resolved`)
          .set('Authorization', `Bearer ${authToken}`)
          .expect(200);
        expect(resolved.body).toMatchObject({ fixedPriceNet: price });
      }

      const bulk = await request(app.getHttpServer())
        .post('/api/labor/operations/bulk-rate')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ hourlyRate: 130, search: `${PREFIX}fixed-` })
        .expect(201);
      expect(bulk.body).toMatchObject({
        count: 2,
        changedCount: 0,
        skippedFixedPriceCount: 2,
        applied: true,
      });

      const removed = await request(app.getHttpServer())
        .patch(`/api/labor/operations/${fixedId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ fixedPriceNet: null })
        .expect(200);
      expect(removed.body).toMatchObject({ fixedPriceNet: null });
    });

    it('AUT-3443: keeps special rates, and a later start changes operations and categories only from that day', async () => {
      const post = (path: string, body: object) =>
        request(app.getHttpServer())
          .post(path)
          .set('Authorization', `Bearer ${authToken}`)
          .send(body);
      const category = await post('/api/labor/categories', {
        name: `${PREFIX}planned`,
        default_hourly_rate: 95,
      }).expect(201);
      const categoryId = (category.body as { id: string }).id;
      const create = async (suffix: string, hourlyRate: number) => {
        const res = await post('/api/labor/operations', {
          code: `${PREFIX}plan-${suffix}`,
          description: 'Planned',
          standardAw: 1,
          hourlyRate,
          categoryId,
        }).expect(201);
        return (res.body as { id: string }).id;
      };
      const standard = [await create('a', 95), await create('b', 95)];
      const special = await create('special', 140);
      const rateOf = async (id: string) =>
        (
          await request(app.getHttpServer())
            .get(`/api/labor/operations/${id}`)
            .set('Authorization', `Bearer ${authToken}`)
            .expect(200)
        ).body.hourlyRate as number;
      const categoryRate = async () =>
        Number(
          (
            await prisma.laborCategory.findFirstOrThrow({
              where: { id: categoryId },
            })
          ).default_hourly_rate,
        );
      const validFrom = siteDay(new Date(Date.now() + 10 * 86_400_000));

      const planned = await post('/api/labor/operations/bulk-rate', {
        hourlyRate: 105,
        categoryId,
        includeCategories: true,
        validFrom,
      }).expect(201);
      expect(planned.body).toMatchObject({
        standardRate: 95,
        changedCount: 2,
        categoryCount: 1,
        validFrom,
      });
      const foreignTenant = await createTestTenant(
        app.get<PrismaService>(PrismaService),
      );
      const foreign = await request(app.getHttpServer())
        .post('/api/labor/operations/bulk-rate')
        .set(
          'Authorization',
          `Bearer ${createTestAuthToken(app.get(AuthService), foreignTenant)}`,
        )
        .send({ hourlyRate: 1, includeCategories: true, categoryId })
        .expect(201);
      expect(foreign.body).toMatchObject({
        count: 0,
        changedCount: 0,
        categoryCount: 0,
      });
      // Before the cutover day the old rate applies, a date on or after it shows the new one.
      expect(await rateOf(standard[0])).toBe(95);
      expect(await categoryRate()).toBe(95);
      const resolved = await request(app.getHttpServer())
        .get(`/api/labor/operations/${standard[0]}/resolved?date=${validFrom}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect((resolved.body as { hourlyRate: number }).hourlyRate).toBe(105);

      // Planning the current rate for the same day withdraws the plan.
      const plan = (hourlyRate: number) =>
        post('/api/labor/operations/bulk-rate', {
          hourlyRate,
          categoryId,
          includeCategories: true,
          includeRates: [95],
          validFrom,
        }).expect(201);
      const withdrawn = await plan(95);
      expect(withdrawn.body).toMatchObject({ plannedCount: 3 });
      expect(
        await prisma.laborRateChange.count({ where: { tenant_id: tenantId } }),
      ).toBe(0);
      await plan(105);

      // The cutover day arrives: move the planned day to today.
      await prisma.laborRateChange.updateMany({
        where: { tenant_id: tenantId },
        data: { valid_from: new Date(`${siteDay(new Date())}T00:00:00.000Z`) },
      });
      expect(await rateOf(standard[0])).toBe(105);
      expect(await rateOf(standard[1])).toBe(105);
      expect(await rateOf(special)).toBe(140);
      expect(await categoryRate()).toBe(105);
      const auditOf = (action: 'CREATE' | 'UPDATE') =>
        prisma.auditLog.findFirstOrThrow({
          where: {
            tenant_id: tenantId,
            entity_type: 'LaborCategory',
            entity_id: categoryId,
            action,
          },
          orderBy: { occurred_at: 'desc' },
        });
      // The planner is named as in their own requests; the CREATE entry is one of those.
      const planner = (await auditOf('CREATE')).actor_user_id;
      expect(planner).toEqual(expect.any(String));
      expect(await auditOf('UPDATE')).toMatchObject({
        actor_type: 'SYSTEM',
        actor_user_id: planner,
      });
      expect(
        await prisma.laborRateChange.count({ where: { tenant_id: tenantId } }),
      ).toBe(0);

      await post('/api/labor/operations/bulk-rate', {
        hourlyRate: 105,
        validFrom: siteDay(new Date(Date.now() - 86_400_000)),
      })
        .expect(400)
        .expect(({ body }) =>
          expect(body).toMatchObject({ code: 'LABOR_BULK_RATE_DATE_PAST' }),
        );
    });

    it('rejects a non-positive rate', async () => {
      await request(app.getHttpServer())
        .post('/api/labor/operations/bulk-rate')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ hourlyRate: 0 })
        .expect(400);
    });
  });

  // ── resolved time and rate (AUT-1175) ───────────────────────────────────

  describe('GET /api/labor/operations/:id/resolved', () => {
    const ts = Date.now();
    let operationId: string;
    let vehicleId: string;
    let customerId: string;
    let groupId: string;
    let otherTenant: TestTenantResult;
    let otherVehicleId: string;
    let otherCustomerId: string;

    const resolvedUrl = (query: string) =>
      `/api/labor/operations/${operationId}/resolved${query}`;

    beforeAll(async () => {
      const group = await prisma.laborPriceGroup.create({
        data: {
          tenant_id: tenantId,
          code: `${PREFIX}PG-${ts}`,
          name: 'Resolved group',
          hourly_rate: 80,
        },
      });
      groupId = group.id;
      const customer = await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Resolve',
          last_name: 'Tester',
          email: `${PREFIX}resolve-${ts}@test.com`,
          labor_price_group_id: groupId,
        },
      });
      customerId = customer.id;
      const vehicle = await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          vin: `${PREFIX}RESOLVE-${ts}`,
          make: 'Skoda',
          model: 'Octavia',
          year: 2019,
        },
      });
      vehicleId = vehicle.id;
      const operation = await prisma.laborOperation.create({
        data: {
          tenant_id: tenantId,
          code: `${PREFIX}RESOLVE-${ts}`,
          description: 'Resolve operation',
          standard_aw: 1.5,
          hourly_rate: 100,
          fitments: {
            create: [
              {
                tenant_id: tenantId,
                make: 'SKODA',
                model: 'octavia',
                year_from: 2015,
                standard_aw: 2.25,
              },
            ],
          },
        },
      });
      operationId = operation.id;

      const base = app.get<PrismaService>(PrismaService);
      otherTenant = await createTestTenant(base);
      const otherPrisma = createTenantAwarePrisma(base, otherTenant.tenantId);
      otherVehicleId = (
        await otherPrisma.vehicle.create({
          data: {
            tenant_id: otherTenant.tenantId,
            vin: `${PREFIX}OTHER-${ts}`,
            make: 'Skoda',
            model: 'Octavia',
            year: 2019,
          },
        })
      ).id;
      otherCustomerId = (
        await otherPrisma.customer.create({
          data: {
            tenant_id: otherTenant.tenantId,
            first_name: 'Other',
            last_name: 'Tenant',
            email: `${PREFIX}other-${ts}@test.com`,
          },
        })
      ).id;
    });

    afterAll(async () => {
      const base = app.get<PrismaService>(PrismaService);
      const otherPrisma = createTenantAwarePrisma(base, otherTenant.tenantId);
      await otherPrisma.vehicle.deleteMany({ where: { id: otherVehicleId } });
      await otherPrisma.customer.deleteMany({ where: { id: otherCustomerId } });
      await prisma.laborFitment.deleteMany({
        where: { labor_operation_id: operationId },
      });
      await prisma.laborOperation.deleteMany({ where: { id: operationId } });
      await prisma.customer.deleteMany({ where: { id: customerId } });
      await prisma.vehicle.deleteMany({ where: { id: vehicleId } });
      await prisma.laborPriceGroup.deleteMany({ where: { id: groupId } });
    });

    it('returns the fitment time and the price group rate', async () => {
      const res = await request(app.getHttpServer())
        .get(resolvedUrl(`?vehicleId=${vehicleId}&customerId=${customerId}`))
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      expect(res.body).toEqual({
        standardAw: 2.25,
        standardHours: 0.225,
        hourlyRate: 80,
        timeSource: 'FITMENT',
        rateSource: 'PRICE_GROUP',
      });
    });

    it('uses the price group rate valid on the service date (AUT-2144)', async () => {
      const startMs = Date.now() + 400 * 86_400_000;
      const startDay = new Date(startMs).toISOString().slice(0, 10);
      const dayBefore = new Date(startMs - 86_400_000)
        .toISOString()
        .slice(0, 10);
      await prisma.laborPriceGroupRate.create({
        data: {
          tenant_id: tenantId,
          labor_price_group_id: groupId,
          hourly_rate: 95,
          valid_from: new Date(`${startDay}T00:00:00.000Z`),
        },
      });
      const rateOn = async (date: string) =>
        (
          (
            await request(app.getHttpServer())
              .get(resolvedUrl(`?customerId=${customerId}&date=${date}`))
              .set('Authorization', `Bearer ${authToken}`)
              .expect(200)
          ).body as { hourlyRate: number }
        ).hourlyRate;

      expect(await rateOn(dayBefore)).toBe(80);
      expect(await rateOn(startDay)).toBe(95);
      await request(app.getHttpServer())
        .get(resolvedUrl(`?customerId=${customerId}&date=not-a-date`))
        .set('Authorization', `Bearer ${authToken}`)
        .expect(400);
    });

    it('returns the operation values without vehicle and customer', async () => {
      const res = await request(app.getHttpServer())
        .get(resolvedUrl(''))
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      expect(res.body).toEqual({
        standardAw: 1.5,
        standardHours: 0.15,
        hourlyRate: 100,
        timeSource: 'OPERATION',
        rateSource: 'OPERATION',
      });
    });

    it("never uses another tenant's vehicle or customer → 404", async () => {
      await request(app.getHttpServer())
        .get(resolvedUrl(`?vehicleId=${otherVehicleId}`))
        .set('Authorization', `Bearer ${authToken}`)
        .expect(404);
      await request(app.getHttpServer())
        .get(resolvedUrl(`?customerId=${otherCustomerId}`))
        .set('Authorization', `Bearer ${authToken}`)
        .expect(404);
    });

    it('is 403 for a role without labor.read', async () => {
      const techBearer = await createMemberBearer(
        app.get<PrismaService>(PrismaService),
        app.get(AuthService),
        otherTenant,
        'TECH',
      );

      await request(app.getHttpServer())
        .get(resolvedUrl(''))
        .set('Authorization', techBearer)
        .expect(403);
    });

    it('does not reprice stored lines when the group rate changes later', async () => {
      const site = await prisma.site.findFirstOrThrow({
        where: { code: 'MAIN' },
      });
      const order = await prisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: site.id,
          customer_id: customerId,
          vehicle_id: vehicleId,
          order_number: `WO-${PREFIX}resolve-${ts}`,
          status: 'INTAKE',
          odometer: 0,
          fuel_level: 50,
        },
      });
      const task = await prisma.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: order.id,
          title: 'Resolve task',
        },
      });
      const line = await prisma.workshopTaskLineItem.create({
        data: {
          tenant_id: tenantId,
          workshop_task_id: task.id,
          type: 'LABOR',
          item_no: 'RESOLVE',
          description: 'Resolve line',
          quantity: 2.25,
          unit_price: 80,
          hourly_rate_snapshot: 80,
          standard_aw: 2.25,
          labor_operation_id: operationId,
        },
      });

      try {
        await prisma.laborPriceGroup.updateMany({
          where: { id: groupId },
          data: { hourly_rate: 120 },
        });
        await prisma.laborFitment.updateMany({
          where: { labor_operation_id: operationId },
          data: { standard_aw: 3 },
        });

        const res = await request(app.getHttpServer())
          .get(resolvedUrl(`?vehicleId=${vehicleId}&customerId=${customerId}`))
          .set('Authorization', `Bearer ${authToken}`)
          .expect(200);
        expect(res.body).toMatchObject({ standardAw: 3, hourlyRate: 120 });

        const stored = await prisma.workshopTaskLineItem.findFirstOrThrow({
          where: { id: line.id },
        });
        expect(Number(stored.unit_price)).toBe(80);
        expect(Number(stored.hourly_rate_snapshot)).toBe(80);
        expect(Number(stored.standard_aw)).toBe(2.25);
        expect(Number(stored.quantity)).toBe(2.25);
      } finally {
        await prisma.workshopTaskLineItem.deleteMany({
          where: { id: line.id },
        });
        await prisma.workshopTask.deleteMany({ where: { id: task.id } });
        await prisma.workshopOrder.deleteMany({ where: { id: order.id } });
      }
    });
  });
});
