import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import {
  signCatalogHitPayload,
  type CatalogHitPayloadClaims,
} from '../src/catalog/catalog-hit-payload.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SystemPrismaService } from '../src/prisma/system-prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestEmployee,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Workshop Order Tasks Role Authorization (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let systemPrisma: SystemPrismaService;
  let prisma: PrismaService;
  let foreignPrisma: PrismaService;
  let auth: AuthService;
  let tenantId: string;
  let siteId: string;
  let foreignTenantId: string;
  let foreignSiteId: string;

  let ownerToken: string;
  let adminToken: string;
  let salesToken: string;
  let techToken: string;
  let demoToken: string;
  let foreignAdminToken: string;

  let demoGrantId: string | undefined;
  let demoAccessRequestId: string | undefined;

  let customerId: string;

  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    systemPrisma = app.get(SystemPrismaService);
    auth = app.get(AuthService);

    const tenant = await createTestTenant(basePrisma, 'aut-847');
    tenantId = tenant.tenantId;
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);

    const foreignTenant = await createTestTenant(basePrisma, 'aut-847-foreign');
    foreignTenantId = foreignTenant.tenantId;
    foreignSiteId = await resolveTestMainSiteId(basePrisma, foreignTenantId);

    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    foreignPrisma = createTenantAwarePrisma(basePrisma, foreignTenantId);

    // Admin from createTestTenant already has active_tenant_id, active_site_id, and SiteMembership
    adminToken = auth.createTestToken({
      sub: tenant.firebaseUid,
      email: tenant.email,
      tenantId,
      role: 'ADMIN',
    });

    const seedScopedUser = async (role: TenantMemberRole) => {
      const uid = `task-${role.toLowerCase()}-${tenantId}`;
      const user = await prisma.user.create({
        data: {
          firebaseUid: uid,
          email: `${role.toLowerCase()}-${tenantId}@test.local`,
          active_tenant_id: tenantId,
        },
      });
      await seedTestTenantMember(basePrisma, {
        tenantId,
        userId: user.id,
        role,
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: user.id,
          site_id: siteId,
          is_active: true,
        },
      });
      await prisma.user.update({
        where: { id: user.id },
        data: { active_site_id: siteId },
      });
      const token = auth.createTestToken({
        sub: uid,
        email: user.email,
        tenantId,
        role,
      });
      return { user, token };
    };

    // Seed Owner
    const ownerSetup = await seedScopedUser('OWNER');
    ownerToken = ownerSetup.token;

    // Seed Sales
    const salesSetup = await seedScopedUser('SALES');
    salesToken = salesSetup.token;

    // Seed Tech (linked to MECHANIC employee for mechanic routes)
    const techSetup = await seedScopedUser('TECH');
    techToken = techSetup.token;
    await seedTestEmployee(prisma, {
      tenantId,
      name: 'Test Mechanic',
      role: 'MECHANIC',
      userId: techSetup.user.id,
    });

    // Seed Demo (read-only viewer role with valid grant)
    const demoSetup = await seedScopedUser('DEMO');
    demoToken = demoSetup.token;
    const accessRequest = await systemPrisma.landingDemoAccessRequest.create({
      data: {
        email: demoSetup.user.email,
        name: 'Demo Viewer',
        betrieb: 'Demo Corp',
        consent_recorded_at: new Date(),
      },
      select: { id: true },
    });
    demoAccessRequestId = accessRequest.id;
    const grant = await systemPrisma.landingDemoSignInGrant.create({
      data: {
        access_request_id: accessRequest.id,
        user_id: demoSetup.user.id,
        expires_at: new Date(Date.now() + 60 * 60 * 1000),
      },
      select: { id: true },
    });
    demoGrantId = grant.id;

    // Foreign Admin from createTestTenant already has active_tenant_id, active_site_id, and SiteMembership
    foreignAdminToken = auth.createTestToken({
      sub: foreignTenant.firebaseUid,
      email: foreignTenant.email,
      tenantId: foreignTenantId,
      role: 'ADMIN',
    });

    // Seed Customer & Vehicle in Tenant A
    const customer = await prisma.customer.create({
      data: {
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        tenant_id: tenantId,
        first_name: 'Max',
        last_name: 'Mustermann',
        type: 'PRIVATE',
      },
    });
    customerId = customer.id;
  });

  afterAll(async () => {
    if (demoGrantId) {
      await systemPrisma.landingDemoSignInGrant.deleteMany({
        where: { id: demoGrantId },
      });
    }
    if (demoAccessRequestId) {
      await systemPrisma.landingDemoAccessRequest.deleteMany({
        where: { id: demoAccessRequestId },
      });
    }
    if (basePrisma && tenantId)
      await cleanupTestTenantGraph(basePrisma, tenantId);
    if (basePrisma && foreignTenantId)
      await cleanupTestTenantGraph(basePrisma, foreignTenantId);
    if (app) await teardownTestApp(app);
  });

  async function createTestOrder(): Promise<{
    orderId: string;
    vehicleId: string;
  }> {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        vin: `VIN-${randomUUID()}`,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        customer_id: customerId,
      },
    });
    const res = await api()
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        customerId,
        vehicleId: vehicle.id,
        odometer: 50000,
        fuelLevel: 80,
        notes: 'Role check test order',
      })
      .expect(201);
    return { orderId: res.body.id as string, vehicleId: vehicle.id };
  }

  async function createTestOrderAndTask(
    title = 'Test Task',
    ownerToken = adminToken,
  ): Promise<{ orderId: string; taskId: string; vehicleId: string }> {
    const { orderId, vehicleId } = await createTestOrder();
    const taskRes = await api()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ title })
      .expect(201);
    return { orderId, taskId: taskRes.body.id as string, vehicleId };
  }

  const backOfficeTokens: Array<[string, () => string]> = [
    ['OWNER', () => ownerToken],
    ['ADMIN', () => adminToken],
    ['SALES', () => salesToken],
  ];

  function createPartHitToken(params: {
    orderId: string;
    taskId: string;
    vehicleId: string;
    articleNumber: string;
  }): string {
    const claims: Omit<CatalogHitPayloadClaims, 'jti' | 'exp'> = {
      tenantId,
      workshopOrderId: params.orderId,
      vehicleId: params.vehicleId,
      taskId: params.taskId,
      concern: 'PARTS',
      sourceSystem: 'test-catalog',
      externalId: `ext-${params.articleNumber}`,
      name: 'Test brake pad',
      articleNumber: params.articleNumber,
      unitPrice: 25,
    };
    return signCatalogHitPayload(claims);
  }

  async function createPickFixture(
    options: { reserve?: boolean; onHand?: number } = {},
  ) {
    const { reserve = true, onHand = 1 } = options;
    const { orderId, taskId } = await createTestOrderAndTask();
    const stamp = `${Date.now()}-${randomUUID().slice(0, 8)}`;
    const bin = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: `ROLE-BIN-${stamp}`,
        name: 'Role check bin',
        type: 'bin',
      },
    });
    const tote = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: `ROLE-TOTE-${stamp}`,
        name: 'Role check tote',
        type: 'staging_tote',
      },
    });
    const catalogItem = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `ROLE-SKU-${stamp}`,
        name: 'Brake pad',
        cost_price: 10,
        retail_price: 20,
      },
    });
    const line = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        item_no: catalogItem.sku,
        description: catalogItem.name,
        quantity: 1,
        unit_price: 20,
        catalog_item_id: catalogItem.id,
      },
    });
    if (reserve) {
      await prisma.partsReservation.create({
        data: {
          tenant_id: tenantId,
          workshop_task_line_item_id: line.id,
          location_id: bin.id,
          kind: 'ON_HAND',
          quantity: 1,
        },
      });
    }
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        catalog_item_id: catalogItem.id,
        site_id: siteId,
        location_id: bin.id,
        quantity_on_hand: onHand,
        quantity_reserved: reserve ? 1 : 0,
      },
    });
    return {
      orderId,
      lineId: line.id,
      toteId: tote.id,
      catalogItemId: catalogItem.id,
    };
  }

  describe('POST /api/workshop/orders/:id/tasks (createTask)', () => {
    it('refuses TECH session with 403', async () => {
      const { orderId } = await createTestOrder();
      await api()
        .post(`/api/workshop/orders/${orderId}/tasks`)
        .set('Authorization', `Bearer ${techToken}`)
        .send({ title: 'Tech Task' })
        .expect(403);
    });

    it.each(backOfficeTokens)(
      'allows %s to create a task',
      async (_role, getToken) => {
        const { orderId } = await createTestOrder();
        const res = await api()
          .post(`/api/workshop/orders/${orderId}/tasks`)
          .set('Authorization', `Bearer ${getToken()}`)
          .send({ title: `Task for ${_role}` })
          .expect(201);

        expect(res.body.title).toBe(`Task for ${_role}`);
        expect(res.body.workshop_order_id).toBe(orderId);
      },
    );
  });

  describe('PATCH /api/workshop/orders/:orderId/tasks/:taskId mechanic (AUT-4739)', () => {
    it('refuses a session without workshop.board.assign with 403, other task edits stay allowed', async () => {
      const { orderId, taskId } = await createTestOrderAndTask();
      const patch = (body: object) =>
        api()
          .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
          .set('Authorization', `Bearer ${demoToken}`)
          .send(body);

      await patch({ mechanicId: null }).expect(403);
      await patch({ title: 'Ölwechsel und Filter' }).expect(200);
    });
  });

  describe('POST /api/workshop/orders/:id/tasks/:taskId/lines/from-catalog', () => {
    it('lets the DEMO session past the role check on catalog line adds (invalid token reaches token validation)', async () => {
      const { orderId, taskId } = await createTestOrderAndTask('Catalog Task');
      await api()
        .post(
          `/api/workshop/orders/${orderId}/tasks/${taskId}/lines/from-catalog`,
        )
        .set('Authorization', `Bearer ${demoToken}`)
        .send({ hitToken: 'invalid' })
        .expect(401);
    });

    it('refuses TECH with 403', async () => {
      const { orderId, taskId } = await createTestOrderAndTask('Catalog Task');
      await api()
        .post(
          `/api/workshop/orders/${orderId}/tasks/${taskId}/lines/from-catalog`,
        )
        .set('Authorization', `Bearer ${techToken}`)
        .send({ hitToken: 'invalid' })
        .expect(403);
    });

    it.each(backOfficeTokens)(
      'allows %s to add a catalog part line',
      async (role, getToken) => {
        const { orderId, taskId, vehicleId } =
          await createTestOrderAndTask('Catalog Task');
        const articleNumber = `PAD${role}`;
        const hitToken = createPartHitToken({
          orderId,
          taskId,
          vehicleId,
          articleNumber,
        });

        const res = await api()
          .post(
            `/api/workshop/orders/${orderId}/tasks/${taskId}/lines/from-catalog`,
          )
          .set('Authorization', `Bearer ${getToken()}`)
          .send({ hitToken })
          .expect(200);

        expect(res.body.line).toMatchObject({
          type: 'PART',
          itemNo: expect.stringContaining(articleNumber),
          partExecutionStatus: 'PENDING_PICK',
        });
        expect(res.body.lineItemsVersion).toBe(1);
        // S10: the purchase price is only for roles with stock.cost.read.
        expect('costPriceEst' in res.body.line).toBe(role !== 'SALES');
      },
    );
  });

  describe('POST /api/workshop/part-requests/:lineItemId/pick-exclusion', () => {
    it('refuses TECH with 403 (AUT-4089)', async () => {
      await api()
        .post(
          '/api/workshop/part-requests/00000000-0000-0000-0000-000000000000/pick-exclusion',
        )
        .set('Authorization', `Bearer ${techToken}`)
        .send({ excluded: true })
        .expect(403);
    });
  });

  describe('POST /api/workshop/orders/:id/pick-parts', () => {
    it('lets the DEMO session past the role check on pick-parts (unknown destination reaches location validation)', async () => {
      const { orderId } = await createTestOrder();
      await api()
        .post(`/api/workshop/orders/${orderId}/pick-parts`)
        .set('Authorization', `Bearer ${demoToken}`)
        .send({
          destinationLocationId: '00000000-0000-0000-0000-000000000000',
          items: [
            {
              workshopTaskLineItemId: '00000000-0000-0000-0000-000000000000',
              quantity: 1,
            },
          ],
        })
        .expect(404);
    });

    it('refuses TECH with 403', async () => {
      const { orderId } = await createTestOrder();
      await api()
        .post(`/api/workshop/orders/${orderId}/pick-parts`)
        .set('Authorization', `Bearer ${techToken}`)
        .send({
          destinationLocationId: '00000000-0000-0000-0000-000000000000',
          items: [
            {
              workshopTaskLineItemId: '00000000-0000-0000-0000-000000000000',
              quantity: 1,
            },
          ],
        })
        .expect(403);
    });

    it.each(backOfficeTokens)(
      'allows %s to pick a reserved part line',
      async (_role, getToken) => {
        const fixture = await createPickFixture();

        const res = await api()
          .post(`/api/workshop/orders/${fixture.orderId}/pick-parts`)
          .set('Authorization', `Bearer ${getToken()}`)
          .send({
            destinationLocationId: fixture.toteId,
            items: [{ workshopTaskLineItemId: fixture.lineId, quantity: 1 }],
          })
          .expect(201);

        expect(res.body).toMatchObject({
          id: fixture.orderId,
          stagingLocationId: fixture.toteId,
          movedLines: [
            {
              workshopTaskLineItemId: fixture.lineId,
              movedQuantity: 1,
            },
          ],
        });
        const stock = await prisma.inventoryStock.findFirst({
          where: {
            tenant_id: tenantId,
            catalog_item_id: fixture.catalogItemId,
            location_id: fixture.toteId,
          },
        });
        expect(Number(stock?.quantity_on_hand)).toBe(1);
      },
    );
  });

  describe('reservation when a catalog part line is created and edited (AUT-2038)', () => {
    async function arrangeCatalogStock(articleNumber: string, onHand: number) {
      const stamp = `${Date.now()}-${randomUUID().slice(0, 8)}`;
      const bin = await prisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: `RES-BIN-${stamp}`,
          name: 'Reservation check bin',
          type: 'bin',
        },
      });
      // The hit token resolves this article by (source_system, external_article_id).
      const catalogItem = await prisma.catalogItem.create({
        data: {
          tenant_id: tenantId,
          sku: `RES-SKU-${stamp}`,
          name: 'Test brake pad',
          cost_price: 10,
          retail_price: 25,
          source_system: 'test-catalog',
          external_article_id: `ext-${articleNumber}`,
        },
      });
      if (onHand > 0) {
        await prisma.inventoryStock.create({
          data: {
            tenant_id: tenantId,
            catalog_item_id: catalogItem.id,
            site_id: siteId,
            location_id: bin.id,
            quantity_on_hand: onHand,
            quantity_reserved: 0,
          },
        });
      }
      return { binId: bin.id, catalogItemId: catalogItem.id };
    }

    async function addCatalogLine(articleNumber: string) {
      const { orderId, taskId, vehicleId } =
        await createTestOrderAndTask('Reservation Task');
      const res = await api()
        .post(
          `/api/workshop/orders/${orderId}/tasks/${taskId}/lines/from-catalog`,
        )
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          hitToken: createPartHitToken({
            orderId,
            taskId,
            vehicleId,
            articleNumber,
          }),
        })
        .expect(200);
      return {
        orderId,
        taskId,
        lineId: res.body.line.id as string,
        version: res.body.lineItemsVersion as number,
      };
    }

    const reservationsOf = (lineId: string) =>
      prisma.partsReservation.findMany({
        where: { tenant_id: tenantId, workshop_task_line_item_id: lineId },
      });

    const reservedAt = async (catalogItemId: string) =>
      Number(
        (
          await prisma.inventoryStock.findFirst({
            where: { tenant_id: tenantId, catalog_item_id: catalogItemId },
          })
        )?.quantity_reserved ?? 0,
      );

    it('books an OPEN ON_HAND reservation at the site bin when the line is created with stock', async () => {
      const articleNumber = `RESA${Date.now()}`;
      const stock = await arrangeCatalogStock(articleNumber, 3);

      const line = await addCatalogLine(articleNumber);

      const reservations = await reservationsOf(line.lineId);
      expect(reservations).toHaveLength(1);
      expect(reservations[0]).toMatchObject({
        kind: 'ON_HAND',
        status: 'OPEN',
        location_id: stock.binId,
      });
      expect(Number(reservations[0]?.quantity)).toBe(1);
      expect(await reservedAt(stock.catalogItemId)).toBe(1);
    });

    it('leaves the line a Fehlmenge without any reservation when the site has no stock', async () => {
      const articleNumber = `RESB${Date.now()}`;
      const stock = await arrangeCatalogStock(articleNumber, 0);

      const line = await addCatalogLine(articleNumber);

      expect(await reservationsOf(line.lineId)).toHaveLength(0);
      expect(await reservedAt(stock.catalogItemId)).toBe(0);
    });

    it('follows a quantity edit and gives the stock back when the line is removed', async () => {
      const articleNumber = `RESC${Date.now()}`;
      const stock = await arrangeCatalogStock(articleNumber, 5);
      const line = await addCatalogLine(articleNumber);
      const lineItem = (quantity: number) => ({
        id: line.lineId,
        type: 'PART',
        itemNo: 'RES',
        description: 'Test brake pad',
        qty: quantity,
        unitPrice: 25,
      });
      const replaceItems = (version: number, items: unknown[]) =>
        api()
          .patch(
            `/api/workshop/orders/${line.orderId}/tasks/${line.taskId}/line-items`,
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ expectedLineItemsVersion: version, items })
          .expect(200);

      await replaceItems(line.version, [lineItem(3)]);
      expect(await reservedAt(stock.catalogItemId)).toBe(3);

      await replaceItems(line.version + 1, [lineItem(2)]);
      expect(await reservedAt(stock.catalogItemId)).toBe(2);

      await replaceItems(line.version + 2, []);

      expect(await reservedAt(stock.catalogItemId)).toBe(0);
      const reservations = await reservationsOf(line.lineId);
      expect(reservations.every((entry) => entry.status === 'CANCELLED')).toBe(
        true,
      );
    });

    async function editQuantity(
      line: { orderId: string; taskId: string; lineId: string },
      version: number,
      quantity: number,
    ) {
      await api()
        .patch(
          `/api/workshop/orders/${line.orderId}/tasks/${line.taskId}/line-items`,
        )
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          expectedLineItemsVersion: version,
          items: [
            {
              id: line.lineId,
              type: 'PART',
              itemNo: 'RES',
              description: 'Test brake pad',
              qty: quantity,
              unitPrice: 25,
            },
          ],
        })
        .expect(200);
    }

    const availabilityOf = async (orderId: string, lineId: string) => {
      const res = await api()
        .get(`/api/workshop/orders/${orderId}/pick-availability`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      return (
        res.body.lines as {
          workshopTaskLineItemId: string;
          reserved: string;
          available: string;
          shortage: string;
        }[]
      ).find((entry) => entry.workshopTaskLineItemId === lineId);
    };

    const addStock = (catalogItemId: string, binId: string, onHand: number) =>
      prisma.inventoryStock.create({
        data: {
          tenant_id: tenantId,
          catalog_item_id: catalogItemId,
          site_id: siteId,
          location_id: binId,
          quantity_on_hand: onHand,
          quantity_reserved: 0,
        },
      });

    it('reserves an unreserved pending-pick line on a quantity edit once stock exists (AUT-2678)', async () => {
      const articleNumber = `RESD${Date.now()}`;
      const stock = await arrangeCatalogStock(articleNumber, 0);
      const line = await addCatalogLine(articleNumber);
      expect(await reservationsOf(line.lineId)).toHaveLength(0);
      await addStock(stock.catalogItemId, stock.binId, 3);

      await editQuantity(line, line.version, 2);

      const reservations = await reservationsOf(line.lineId);
      expect(reservations).toHaveLength(1);
      expect(reservations[0]).toMatchObject({
        kind: 'ON_HAND',
        status: 'OPEN',
        location_id: stock.binId,
      });
      expect(Number(reservations[0]?.quantity)).toBe(2);
      expect(await reservedAt(stock.catalogItemId)).toBe(2);
    });

    it('reserves only the free stock when the quantity exceeds it; the rest stays a Fehlmenge (AUT-2678)', async () => {
      const articleNumber = `RESE${Date.now()}`;
      const stock = await arrangeCatalogStock(articleNumber, 0);
      const line = await addCatalogLine(articleNumber);
      await addStock(stock.catalogItemId, stock.binId, 2);

      await editQuantity(line, line.version, 5);

      expect(await reservedAt(stock.catalogItemId)).toBe(2);
      expect(await availabilityOf(line.orderId, line.lineId)).toMatchObject({
        reserved: '2',
        shortage: '3',
      });
    });

    it('keeps the reservation and adds at most the free stock when the quantity grows past stock (AUT-2678)', async () => {
      const articleNumber = `RESF${Date.now()}`;
      const stock = await arrangeCatalogStock(articleNumber, 2);
      const line = await addCatalogLine(articleNumber);
      const [original] = await reservationsOf(line.lineId);
      expect(Number(original?.quantity)).toBe(1);

      await editQuantity(line, line.version, 6);

      expect(await reservedAt(stock.catalogItemId)).toBe(2);
      const after = await reservationsOf(line.lineId);
      const kept = after.find((entry) => entry.id === original?.id);
      expect(kept).toMatchObject({ status: 'OPEN' });
      expect(Number(kept?.quantity)).toBe(1);
      const total = after.reduce(
        (sum, entry) => sum + Number(entry.quantity),
        0,
      );
      expect(total).toBe(2);
    });

    it('reopens a staged line when the quantity is raised, so the rest can be picked, issued and the task finished (AUT-4076)', async () => {
      const articleNumber = `RESH${Date.now()}`;
      const stock = await arrangeCatalogStock(articleNumber, 5);
      const line = await addCatalogLine(articleNumber);
      const tote = await prisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: `T-${articleNumber}`,
          name: 'Raise tote',
          type: 'staging_tote',
        },
      });
      const orderPath = `/api/workshop/orders/${line.orderId}`;
      const linePath = `${orderPath}/tasks/${line.taskId}/line-items/${line.lineId}`;
      const post = (path: string, body: object = {}) =>
        api()
          .post(path)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(body);
      const pick = (quantity: number) =>
        post(`${orderPath}/pick-parts`, {
          destinationLocationId: tote.id,
          items: [{ workshopTaskLineItemId: line.lineId, quantity }],
        }).expect(201);
      const currentVersion = async () =>
        (
          await prisma.workshopTask.findFirstOrThrow({
            where: { tenant_id: tenantId, id: line.taskId },
          })
        ).line_items_version;
      const pickListRow = async () => {
        const res = await api()
          .get('/api/workshop/pick-list?pageSize=100')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        return (
          res.body.data as {
            id: string;
            staging: { quantity?: { picked: number; required: number } };
            progress: { open: number; total: number };
          }[]
        ).find((order) => order.id === line.orderId);
      };
      /** Line status, reservation sums and stock per location, read from the DB. */
      const snapshot = async () => {
        const row = await prisma.workshopTaskLineItem.findFirstOrThrow({
          where: { tenant_id: tenantId, id: line.lineId },
        });
        const reservations = await reservationsOf(line.lineId);
        const sum = (
          field: 'quantity' | 'quantity_staged' | 'quantity_consumed',
        ) => reservations.reduce((acc, r) => acc + Number(r[field]), 0);
        const stockAt = async (locationId: string) => {
          const entry = await prisma.inventoryStock.findFirst({
            where: {
              tenant_id: tenantId,
              catalog_item_id: stock.catalogItemId,
              location_id: locationId,
            },
          });
          return [
            Number(entry?.quantity_on_hand ?? 0),
            Number(entry?.quantity_reserved ?? 0),
          ];
        };
        return {
          status: row.part_execution_status,
          reserved: sum('quantity'),
          staged: sum('quantity_staged'),
          consumed: sum('quantity_consumed'),
          bin: await stockAt(stock.binId),
          tote: await stockAt(tote.id),
        };
      };

      await editQuantity(line, line.version, 2);
      await pick(2);
      expect(await snapshot()).toMatchObject({
        status: 'STAGED',
        staged: 2,
        bin: [3, 0],
        tote: [2, 0],
      });
      expect(await pickListRow()).toBeUndefined();

      await editQuantity(line, await currentVersion(), 3);
      expect(await snapshot()).toEqual({
        status: 'PENDING_PICK',
        reserved: 3,
        staged: 2,
        consumed: 0,
        bin: [3, 1],
        tote: [2, 0],
      });
      expect(await pickListRow()).toMatchObject({
        staging: { quantity: { picked: 2, required: 3 } },
        progress: { open: 1, total: 1 },
      });
      expect(await availabilityOf(line.orderId, line.lineId)).toMatchObject({
        reserved: '1',
        shortage: '0',
      });

      await pick(1);
      expect(await snapshot()).toMatchObject({
        status: 'STAGED',
        staged: 3,
        bin: [2, 0],
        tote: [3, 0],
      });
      expect(await pickListRow()).toBeUndefined();

      await post(`${linePath}/issue`).expect(200);
      expect(await snapshot()).toEqual({
        status: 'CONSUMED',
        reserved: 3,
        staged: 0,
        consumed: 3,
        bin: [2, 0],
        tote: [0, 0],
      });

      await api()
        .patch(`${orderPath}/tasks/${line.taskId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'DONE' })
        .expect(200);
    });

    it('shows a partly reserved article as reserved to another order (AUT-2678)', async () => {
      const articleNumber = `RESG${Date.now()}`;
      const stock = await arrangeCatalogStock(articleNumber, 0);
      const first = await addCatalogLine(articleNumber);
      await addStock(stock.catalogItemId, stock.binId, 2);
      await editQuantity(first, first.version, 4);

      const second = await addCatalogLine(articleNumber);

      expect(await reservationsOf(second.lineId)).toHaveLength(0);
      expect(await availabilityOf(second.orderId, second.lineId)).toMatchObject(
        { reserved: '0', available: '0', shortage: '1' },
      );
    });
  });

  describe.each([
    ['staging-totes', 'AUT-2045', { totes: expect.any(Array) }],
    ['pick-scan-code?code=W-1234', 'AUT-4097', { part: null }],
  ])('GET /api/workshop/orders/:id/%s (%s)', (path, _ticket, body) => {
    it('refuses TECH with 403', async () => {
      const { orderId } = await createTestOrder();
      await api()
        .get(`/api/workshop/orders/${orderId}/${path}`)
        .set('Authorization', `Bearer ${techToken}`)
        .expect(403);
    });

    it.each(backOfficeTokens)('allows %s', async (_role, getToken) => {
      const { orderId } = await createTestOrder();
      const res = await api()
        .get(`/api/workshop/orders/${orderId}/${path}`)
        .set('Authorization', `Bearer ${getToken()}`)
        .expect(200);
      expect(res.body).toMatchObject(body);
    });
  });

  describe('GET /api/workshop/orders/:id/pick-availability (AUT-2038)', () => {
    it('refuses TECH with 403', async () => {
      const { orderId } = await createTestOrder();
      await api()
        .get(`/api/workshop/orders/${orderId}/pick-availability`)
        .set('Authorization', `Bearer ${techToken}`)
        .expect(403);
    });

    it.each(backOfficeTokens)(
      'allows %s and reports the Fehlmenge',
      async (_role, getToken) => {
        const fixture = await createPickFixture({ reserve: false, onHand: 0 });

        const res = await api()
          .get(`/api/workshop/orders/${fixture.orderId}/pick-availability`)
          .set('Authorization', `Bearer ${getToken()}`)
          .expect(200);

        expect(res.body.lines).toEqual([
          {
            workshopTaskLineItemId: fixture.lineId,
            remaining: '1',
            shortage: '1',
            reserved: '0',
            available: '0',
            ordered: '0',
            releasable: '0',
            requested: '0',
            purchaseOrder: null,
            location: null,
            bins: [],
          },
        ]);
      },
    );

    it('reports no shortage when the site has free stock', async () => {
      const fixture = await createPickFixture({ reserve: false, onHand: 3 });

      const res = await api()
        .get(`/api/workshop/orders/${fixture.orderId}/pick-availability`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(res.body.lines).toEqual([
        {
          workshopTaskLineItemId: fixture.lineId,
          remaining: '1',
          shortage: '0',
          reserved: '0',
          available: '3',
          ordered: '0',
          releasable: '0',
          requested: '0',
          purchaseOrder: null,
          location: expect.objectContaining({ id: expect.any(String) }),
          bins: [expect.objectContaining({ planned: '1', available: '3' })],
        },
      ]);
    });
  });

  describe('POST /api/workshop/orders/:id/pick-lines/:lineId/release-ordered (AUT-2762)', () => {
    const release = (orderId: string, lineId: string, token: string) =>
      api()
        .post(
          `/api/workshop/orders/${orderId}/pick-lines/${lineId}/release-ordered`,
        )
        .set('Authorization', `Bearer ${token}`);

    const pickOne = (
      fixture: { orderId: string; toteId: string; lineId: string },
      status: number,
    ) =>
      api()
        .post(`/api/workshop/orders/${fixture.orderId}/pick-parts`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          destinationLocationId: fixture.toteId,
          items: [{ workshopTaskLineItemId: fixture.lineId, quantity: 1 }],
        })
        .expect(status);

    async function bindToRequisition(lineId: string) {
      return prisma.partsReservation.create({
        data: {
          tenant_id: tenantId,
          workshop_task_line_item_id: lineId,
          kind: 'REQUISITION',
          status: 'ORDERED',
          quantity: 1,
        },
      });
    }

    it('refuses TECH with 403', async () => {
      const fixture = await createPickFixture({ reserve: false, onHand: 3 });
      await release(fixture.orderId, fixture.lineId, techToken).expect(403);
    });

    it('frees an ordered line so the free stock can be picked', async () => {
      const fixture = await createPickFixture({ reserve: false, onHand: 3 });
      const bound = await bindToRequisition(fixture.lineId);

      const before = await api()
        .get(`/api/workshop/orders/${fixture.orderId}/pick-availability`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(before.body.lines[0]).toMatchObject({
        ordered: '1',
        shortage: '0',
      });
      await pickOne(fixture, 422);

      const res = await release(
        fixture.orderId,
        fixture.lineId,
        adminToken,
      ).expect(201);
      expect(res.body).toEqual({ lineId: fixture.lineId, released: '1' });

      const after = await api()
        .get(`/api/workshop/orders/${fixture.orderId}/pick-availability`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(after.body.lines[0]).toMatchObject({
        ordered: '0',
        purchaseOrder: null,
      });
      await pickOne(fixture, 201);
      const reservation = await prisma.partsReservation.findFirst({
        where: { id: bound.id, tenant_id: tenantId },
      });
      expect(reservation?.status).toBe('CANCELLED');
    });

    it('releases nothing for a line that is not ordered', async () => {
      const fixture = await createPickFixture({ reserve: false, onHand: 3 });
      const res = await release(
        fixture.orderId,
        fixture.lineId,
        adminToken,
      ).expect(201);
      expect(res.body.released).toBe('0');
    });

    it('answers 404 for a line of another order', async () => {
      const fixture = await createPickFixture({ reserve: false, onHand: 3 });
      const other = await createTestOrder();
      await release(other.orderId, fixture.lineId, adminToken).expect(404);
    });
  });

  describe('GET /api/workshop/pick-shortages (AUT-2043)', () => {
    it('refuses TECH with 403', async () => {
      const { orderId } = await createTestOrder();
      await api()
        .get(`/api/workshop/pick-shortages?orderIds=${orderId}`)
        .set('Authorization', `Bearer ${techToken}`)
        .expect(403);
    });

    it('rejects a missing or malformed id list with 400', async () => {
      await api()
        .get('/api/workshop/pick-shortages?orderIds=not-a-uuid')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(400);
    });

    it.each(backOfficeTokens)(
      'allows %s and lists only the orders in Fehlmenge',
      async (_role, getToken) => {
        const short = await createPickFixture({ reserve: false, onHand: 0 });
        const covered = await createPickFixture({ reserve: false, onHand: 3 });

        const res = await api()
          .get(
            `/api/workshop/pick-shortages?orderIds=${short.orderId},${covered.orderId}`,
          )
          .set('Authorization', `Bearer ${getToken()}`)
          .expect(200);

        expect(res.body.shortageOrderIds).toEqual([short.orderId]);
      },
    );
  });

  describe('POST /api/workshop/orders/:id/pick-parts without a prior reservation (AUT-2038)', () => {
    const pickOne = (
      fixture: { orderId: string; toteId: string; lineId: string },
      status: number,
    ) =>
      api()
        .post(`/api/workshop/orders/${fixture.orderId}/pick-parts`)
        .set('Authorization', `Bearer ${backOfficeTokens[0][1]()}`)
        .send({
          destinationLocationId: fixture.toteId,
          items: [{ workshopTaskLineItemId: fixture.lineId, quantity: 1 }],
        })
        .expect(status);

    it('reserves free stock, stages it to the tote and marks the line STAGED', async () => {
      const fixture = await createPickFixture({ reserve: false, onHand: 3 });

      await pickOne(fixture, 201);

      const reservations = await prisma.partsReservation.findMany({
        where: {
          tenant_id: tenantId,
          workshop_task_line_item_id: fixture.lineId,
        },
      });
      expect(reservations).toHaveLength(1);
      expect(reservations[0]).toMatchObject({
        kind: 'ON_HAND',
        status: 'STAGED',
      });
      expect(Number(reservations[0]?.quantity_staged)).toBe(1);
      const transactions = await prisma.inventoryTransaction.findMany({
        where: {
          tenant_id: tenantId,
          item_id: fixture.catalogItemId,
          parts_reservation_id: reservations[0]?.id,
        },
      });
      expect(transactions.map((entry) => entry.type).sort()).toEqual([
        'TRANSFER_IN',
        'TRANSFER_OUT',
      ]);
      const line = await prisma.workshopTaskLineItem.findFirst({
        where: { tenant_id: tenantId, id: fixture.lineId },
      });
      expect(line?.part_execution_status).toBe('STAGED');
      const bin = await prisma.inventoryStock.findFirst({
        where: {
          tenant_id: tenantId,
          catalog_item_id: fixture.catalogItemId,
          location: { type: 'bin' },
        },
      });
      expect(Number(bin?.quantity_on_hand)).toBe(2);
      expect(Number(bin?.quantity_reserved)).toBe(0);
    });

    it('answers PICK_STOCK_SHORTAGE and reserves nothing when the site has no stock', async () => {
      const fixture = await createPickFixture({ reserve: false, onHand: 0 });

      const res = await pickOne(fixture, 422);

      expect(res.body).toMatchObject({
        code: 'PICK_STOCK_SHORTAGE',
        lineId: fixture.lineId,
        requested: '1',
        missing: '1',
        available: '0',
        pickable: '0',
      });
      expect(
        await prisma.partsReservation.count({
          where: {
            tenant_id: tenantId,
            workshop_task_line_item_id: fixture.lineId,
          },
        }),
      ).toBe(0);
    });
  });

  describe('POST /api/workshop/orders/:id/pick-parts with an Idempotency-Key (AUT-4085)', () => {
    type Fixture = Awaited<ReturnType<typeof createPickFixture>>;

    async function createThreePieceFixture() {
      const fixture = await createPickFixture({ reserve: false, onHand: 3 });
      await prisma.workshopTaskLineItem.update({
        where: { id: fixture.lineId },
        data: { quantity: 3 },
      });
      return fixture;
    }

    const pick = (fixture: Fixture, key: string, quantity = 1) =>
      api()
        .post(`/api/workshop/orders/${fixture.orderId}/pick-parts`)
        .set('Authorization', `Bearer ${backOfficeTokens[0][1]()}`)
        .set('Idempotency-Key', key)
        .send({
          destinationLocationId: fixture.toteId,
          items: [{ workshopTaskLineItemId: fixture.lineId, quantity }],
        });

    async function stagedQuantity(fixture: Fixture) {
      const reservations = await prisma.partsReservation.findMany({
        where: {
          tenant_id: tenantId,
          workshop_task_line_item_id: fixture.lineId,
        },
      });
      return reservations.reduce(
        (sum, reservation) => sum + Number(reservation.quantity_staged),
        0,
      );
    }

    const transferCount = (fixture: Fixture) =>
      prisma.inventoryTransaction.count({
        where: { tenant_id: tenantId, item_id: fixture.catalogItemId },
      });

    it('books three parallel requests with one key once and answers all three alike', async () => {
      const fixture = await createThreePieceFixture();
      const key = randomUUID();

      const responses = await Promise.all([
        pick(fixture, key),
        pick(fixture, key),
        pick(fixture, key),
      ]);

      expect(responses.map((res) => res.status)).toEqual([201, 201, 201]);
      expect(responses[0].body.movedLines).toHaveLength(1);
      expect(responses[1].body).toEqual(responses[0].body);
      expect(responses[2].body).toEqual(responses[0].body);
      expect(await stagedQuantity(fixture)).toBe(1);
      // One TRANSFER_OUT and one TRANSFER_IN.
      expect(await transferCount(fixture)).toBe(2);
    });

    it('books two deliberate part picks with two keys', async () => {
      const fixture = await createThreePieceFixture();

      await pick(fixture, randomUUID()).expect(201);
      await pick(fixture, randomUUID()).expect(201);

      expect(await stagedQuantity(fixture)).toBe(2);
    });

    it('refuses a used key with another quantity and books nothing more', async () => {
      const fixture = await createThreePieceFixture();
      const key = randomUUID();
      await pick(fixture, key).expect(201);

      const res = await pick(fixture, key, 2).expect(422);

      expect(res.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
      expect(await stagedQuantity(fixture)).toBe(1);
    });

    it('keeps the key free after a refused booking', async () => {
      const fixture = await createThreePieceFixture();
      const key = randomUUID();

      await pick(fixture, key, 4).expect(422);
      await pick(fixture, key).expect(201);

      expect(await stagedQuantity(fixture)).toBe(1);
    });

    it('scopes the key to the tenant', async () => {
      const fixture = await createThreePieceFixture();
      const key = randomUUID();
      await foreignPrisma.httpIdempotencyKey.create({
        data: {
          tenant_id: foreignTenantId,
          scope: 'workshop-orders.pick-parts',
          key,
          request_hash: 'other-tenant',
          resource_id: 'other-booking',
          expires_at: new Date(Date.now() + 60_000),
        },
      });

      await pick(fixture, key).expect(201);

      expect(await stagedQuantity(fixture)).toBe(1);
    });
  });

  describe('PATCH /api/workshop/orders/:orderId/tasks/:taskId/line-items (replaceTaskLineItems)', () => {
    it('allows the DEMO session to replace task line items', async () => {
      const { orderId, taskId } =
        await createTestOrderAndTask('Line Items Task');

      const res = await api()
        .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
        .set('Authorization', `Bearer ${demoToken}`)
        .send({
          expectedLineItemsVersion: 0,
          items: [
            {
              type: 'LABOR',
              itemNo: 'LAB-1',
              description: 'Labor',
              qty: 1,
              unitPrice: 50,
            },
          ],
        })
        .expect(200);

      expect(res.body.id).toBe(orderId);
    });

    it('refuses TECH with 403', async () => {
      const { orderId, taskId } =
        await createTestOrderAndTask('Line Items Task');

      await api()
        .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
        .set('Authorization', `Bearer ${techToken}`)
        .send({
          expectedLineItemsVersion: 0,
          items: [
            {
              type: 'LABOR',
              itemNo: 'LAB-1',
              description: 'Labor',
              qty: 1,
              unitPrice: 50,
            },
          ],
        })
        .expect(403);
    });

    it.each(backOfficeTokens)(
      'allows %s to replace task line items',
      async (_role, getToken) => {
        const { orderId, taskId } = await createTestOrderAndTask(
          `Line Task for ${_role}`,
        );

        const res = await api()
          .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
          .set('Authorization', `Bearer ${getToken()}`)
          .send({
            expectedLineItemsVersion: 0,
            items: [
              {
                type: 'LABOR',
                itemNo: `LAB-${_role}`,
                description: 'Work',
                qty: 1,
                unitPrice: 75,
              },
            ],
          })
          .expect(200);

        expect(res.body.id).toBe(orderId);
      },
    );
  });

  describe('PATCH /api/workshop/orders/:orderId/tasks/:taskId (updateTask)', () => {
    // AUT-847 product decision: demo sessions may write workshop tasks exactly like workshop orders
    // (same demo allowlist); real tenant users without the back-office role stay refused.
    it.each([
      {
        label: 'demo session',
        token: () => demoToken,
        allowed: true,
        createTitle: 'DEMO-authored Task',
        editTitle: 'DEMO-edited Task',
      },
      {
        label: 'TECH tenant user',
        token: () => techToken,
        allowed: false,
        createTitle: 'TECH-authored Task',
        editTitle: 'TECH-edited Task',
      },
    ])(
      'handles create-then-edit task writes for a $label',
      async ({ token, allowed, createTitle, editTitle }) => {
        const { orderId } = await createTestOrder();
        const createRes = await api()
          .post(`/api/workshop/orders/${orderId}/tasks`)
          .set('Authorization', `Bearer ${token()}`)
          .send({ title: createTitle });

        if (!allowed) {
          expect(createRes.status).toBe(403);
          const editRes = await api()
            .patch(`/api/workshop/orders/${orderId}/tasks/${randomUUID()}`)
            .set('Authorization', `Bearer ${token()}`)
            .send({ title: editTitle });
          expect(editRes.status).toBe(403);
          return;
        }

        expect(createRes.status).toBe(201);
        const taskId = createRes.body.id as string;
        const editRes = await api()
          .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
          .set('Authorization', `Bearer ${token()}`)
          .send({ title: editTitle })
          .expect(200);
        expect(
          editRes.body.tasks.find((t: { id: string }) => t.id === taskId)
            ?.title,
        ).toBe(editTitle);
      },
    );

    it.each(backOfficeTokens)(
      'allows %s to update task',
      async (_role, getToken) => {
        const { orderId, taskId } =
          await createTestOrderAndTask('Original Title');

        const res = await api()
          .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
          .set('Authorization', `Bearer ${getToken()}`)
          .send({ title: `Updated by ${_role}` })
          .expect(200);

        expect(
          res.body.tasks.find((t: { id: string }) => t.id === taskId)?.title,
        ).toBe(`Updated by ${_role}`);
      },
    );
  });

  describe('DELETE /api/workshop/orders/:orderId/tasks/:taskId (deleteTask)', () => {
    it('refuses DEMO viewer role with 403', async () => {
      const { orderId, taskId } =
        await createTestOrderAndTask('Task to Delete');

      await api()
        .delete(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
        .set('Authorization', `Bearer ${demoToken}`)
        .expect(403);
    });

    it('refuses TECH with 403', async () => {
      const { orderId, taskId } =
        await createTestOrderAndTask('Task to Delete');

      await api()
        .delete(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
        .set('Authorization', `Bearer ${techToken}`)
        .expect(403);
    });

    it.each(backOfficeTokens)(
      'allows %s to delete a task',
      async (_role, getToken) => {
        const { orderId, taskId } = await createTestOrderAndTask(
          `Delete by ${_role}`,
        );

        const res = await api()
          .delete(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
          .set('Authorization', `Bearer ${getToken()}`)
          .expect(200);

        expect(
          res.body.tasks.find((t: { id: string }) => t.id === taskId),
        ).toBeUndefined();
      },
    );
  });

  describe('Checklist updates and Mechanic execution', () => {
    it('allows the DEMO session to update the task checklist on the back-office route', async () => {
      const { orderId, taskId } =
        await createTestOrderAndTask('Checklist Task');
      const inspection = await prisma.workshopInspection.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: orderId,
          workshop_task_id: taskId,
          title: 'Demo Inspection',
        },
      });
      const item = await prisma.workshopInspectionItem.create({
        data: {
          tenant_id: tenantId,
          workshop_inspection_id: inspection.id,
          label_snapshot: 'Test Item',
        },
      });

      const res = await api()
        .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/checklist`)
        .set('Authorization', `Bearer ${demoToken}`)
        .send({ items: [{ id: item.id, passed: true }] })
        .expect(200);

      expect(res.body.id).toBe(inspection.id);
      expect(
        res.body.items.find(
          (candidate: { id: string }) => candidate.id === item.id,
        ),
      ).toMatchObject({ passed: true });
    });

    it('refuses TECH with 403 on back-office task checklist update', async () => {
      const { orderId, taskId } =
        await createTestOrderAndTask('Checklist Task');

      await api()
        .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/checklist`)
        .set('Authorization', `Bearer ${techToken}`)
        .send({
          items: [
            {
              id: '00000000-0000-0000-0000-000000000000',
              passed: true,
            },
          ],
        })
        .expect(403);
    });

    it.each(backOfficeTokens)(
      'allows %s to update the task checklist on the back-office route',
      async (_role, getToken) => {
        const { orderId, taskId } =
          await createTestOrderAndTask('Checklist Task');
        const inspection = await prisma.workshopInspection.create({
          data: {
            tenant_id: tenantId,
            workshop_order_id: orderId,
            workshop_task_id: taskId,
            title: 'Back-office Inspection',
          },
        });
        const item = await prisma.workshopInspectionItem.create({
          data: {
            tenant_id: tenantId,
            workshop_inspection_id: inspection.id,
            label_snapshot: 'Test Item',
          },
        });

        const res = await api()
          .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/checklist`)
          .set('Authorization', `Bearer ${getToken()}`)
          .send({ items: [{ id: item.id, passed: true }] })
          .expect(200);

        expect(res.body.id).toBe(inspection.id);
        expect(
          res.body.items.find(
            (candidate: { id: string }) => candidate.id === item.id,
          ),
        ).toMatchObject({ passed: true });
      },
    );

    it('refuses a back-office role with 403 on the mechanic checklist route', async () => {
      const { orderId, taskId } = await createTestOrderAndTask('Mechanic Task');
      const item = await prisma.workshopInspectionItem.create({
        data: {
          tenant_id: tenantId,
          workshop_inspection_id: (
            await prisma.workshopInspection.create({
              data: {
                tenant_id: tenantId,
                workshop_order_id: orderId,
                workshop_task_id: taskId,
                title: 'Mechanic Inspection',
              },
            })
          ).id,
          label_snapshot: 'Test Item',
        },
      });

      await api()
        .patch(`/api/mechanic/tasks/${taskId}/checklist`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ items: [{ id: item.id, passed: true }] })
        .expect(403);
    });

    it('allows TECH session to update task checklist via mechanic surface', async () => {
      const { orderId, taskId } = await createTestOrderAndTask('Mechanic Task');

      // Create inspection and assign task to this mechanic
      const mechanicEmployee = await prisma.employee.findFirstOrThrow({
        where: { tenant_id: tenantId, role: 'MECHANIC' },
      });
      await prisma.workshopTask.update({
        where: { id: taskId },
        data: { mechanic_id: mechanicEmployee.id },
      });
      const inspection = await prisma.workshopInspection.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: orderId,
          workshop_task_id: taskId,
          title: 'Test Inspection',
        },
      });
      const item = await prisma.workshopInspectionItem.create({
        data: {
          tenant_id: tenantId,
          workshop_inspection_id: inspection.id,
          label_snapshot: 'Test Item',
        },
      });

      // Mechanic updates checklist
      const res = await api()
        .patch(`/api/mechanic/tasks/${taskId}/checklist`)
        .set('Authorization', `Bearer ${techToken}`)
        .send({
          items: [{ id: item.id, passed: true, notes: 'Checked by tech' }],
        })
        .expect(200);

      expect(res.body.id).toBe(inspection.id);
    });
  });

  describe('Cross-tenant isolation', () => {
    it('returns 404 when allowed role in Tenant B tries to write to Tenant A task', async () => {
      const { orderId, taskId } = await createTestOrderAndTask('Tenant A Task');

      // Foreign Admin in Tenant B tries to delete task in Tenant A
      await api()
        .delete(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
        .set('Authorization', `Bearer ${foreignAdminToken}`)
        .expect(404);

      // Foreign Admin in Tenant B tries to create task on Tenant A order
      await api()
        .post(`/api/workshop/orders/${orderId}/tasks`)
        .set('Authorization', `Bearer ${foreignAdminToken}`)
        .send({ title: 'Cross Tenant Task' })
        .expect(404);
    });
  });
});
