import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

interface PartHit {
  supplierPartNumber: string;
  quantityOnHand: number;
  binLocation: string | null;
  supersededBy?: { supplierPartNumber: string; quantityOnHand: number };
}

describe('Workshop successors of superseded parts (e2e, AUT-4058)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let auth: AuthService;
  let tenantId: string;
  let foreignTenantId: string;
  let token: string;
  let foreignToken: string;
  let orderId: string;
  const ids: Record<string, string> = {};

  const get = (path: string, bearer = token) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${bearer}`);

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    auth = app.get(AuthService);

    const tenant = await createTestTenant(basePrisma, 'aut-4058');
    tenantId = tenant.tenantId;
    token = createTestAuthToken(auth, tenant);
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const foreign = await createTestTenant(basePrisma, 'aut-4058-foreign');
    foreignTenantId = foreign.tenantId;
    foreignToken = createTestAuthToken(auth, foreign);

    // 403-C is replaced by 403-Q, which is replaced by 561-B (25 in bin A-01).
    for (const [sku, successor] of [
      ['06J-115-561-B', null],
      ['06J-115-403-Q', '06J-115-561-B'],
      ['06J-115-403-C', '06J-115-403-Q'],
    ] as const) {
      const item = await prisma.catalogItem.create({
        data: {
          tenant_id: tenantId,
          sku,
          name: 'Ölfilter',
          cost_price: 4,
          retail_price: 12,
          superseded_by_id: successor ? ids[successor] : null,
        },
      });
      ids[sku] = item.id;
    }
    const bin = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: 'A-01',
        name: 'Fach A-01',
        type: 'bin',
      },
    });
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: ids['06J-115-561-B'],
        location_id: bin.id,
        quantity_on_hand: 25,
      },
    });

    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Erika',
        last_name: 'Muster',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        vin: `VIN-${randomUUID()}`,
        make: 'VW',
        model: 'Golf',
        year: 2020,
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        order_number: `WO-${randomUUID()}`,
        status: 'INTAKE',
        odometer: 0,
        fuel_level: 50,
      },
    });
    orderId = order.id;
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: orderId,
        title: 'Ölservice',
      },
    });
    await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: task.id,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        catalog_item_id: ids['06J-115-403-C'],
        item_no: '06J-115-403-C',
        description: 'Ölfilter',
        quantity: 1,
        unit_price: 12,
      },
    });
  });

  afterAll(async () => {
    if (basePrisma && tenantId)
      await cleanupTestTenantGraph(basePrisma, tenantId);
    if (basePrisma && foreignTenantId)
      await cleanupTestTenantGraph(basePrisma, foreignTenantId);
    if (app) await teardownTestApp(app);
  });

  it('finds the last part of a two-step chain for an old number, with stock', async () => {
    const res = await get('/api/catalog/search')
      .query({ q: '06J-115-403-C', workshopOrderId: orderId })
      .expect(200);
    const parts = (res.body as { parts: PartHit[] }).parts;
    expect(parts.map((part) => part.supplierPartNumber)).toEqual([
      '06J-115-561-B',
      '06J-115-403-C',
    ]);
    expect(parts[0]).toMatchObject({ quantityOnHand: 25, binLocation: 'A-01' });
    expect(parts[1].supersededBy).toMatchObject({
      supplierPartNumber: '06J-115-561-B',
      quantityOnHand: 25,
    });
  });

  it('names the successor with stock and bin for a superseded order line', async () => {
    const res = await get(
      `/api/workshop/orders/${orderId}/part-successors`,
    ).expect(200);
    expect(res.body).toEqual({
      data: [
        {
          catalogItemId: ids['06J-115-403-C'],
          successor: expect.objectContaining({
            catalogItemId: ids['06J-115-561-B'],
            supplierPartNumber: '06J-115-561-B',
            quantityOnHand: 25,
            binLocation: 'A-01',
            costPrice: null,
          }),
        },
      ],
    });
  });

  it('does not show the order to another tenant', async () => {
    await get(
      `/api/workshop/orders/${orderId}/part-successors`,
      foreignToken,
    ).expect(404);
  });

  it.each(['TECH', 'ACCOUNTING'] as const)(
    'refuses %s with 403',
    async (role) => {
      const uid = `${role}-${tenantId}`;
      const user = await prisma.user.create({
        data: {
          firebaseUid: uid,
          email: `${uid}@test.local`,
          active_tenant_id: tenantId,
        },
      });
      await seedTestTenantMember(basePrisma, {
        tenantId,
        userId: user.id,
        role,
      });
      const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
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
      const bearer = auth.createTestToken({
        sub: uid,
        email: user.email,
        tenantId,
        role,
      });
      await get(
        `/api/workshop/orders/${orderId}/part-successors`,
        bearer,
      ).expect(403);
    },
  );
});
