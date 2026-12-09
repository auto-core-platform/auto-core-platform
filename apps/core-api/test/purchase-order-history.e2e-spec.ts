import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';

import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  purgeTestInventoryTransactions,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

interface HistoryEvent {
  type: string;
  from: string | null;
  to: string | null;
  itemLabel: string | null;
  actor: { userId: string | null; email: string | null } | null;
}

describe('Purchase order history (e2e, AUT-1577)', () => {
  let app: INestApplication;
  let authToken: string;
  let basePrisma: PrismaService;
  let tenantId: string;
  let vendorId: string;
  let oilFilterId: string;
  let sparkPlugId: string;
  let wiperId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get<PrismaService>(PrismaService);
    const testTenant = await createTestTenant(basePrisma);
    tenantId = testTenant.tenantId;
    const prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), testTenant);
    await purgeTestInventoryTransactions(basePrisma, tenantId);

    vendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenantId,
          name: 'History Vendor',
          email: 'history@vendor.test',
          account_number: 'HIST001',
        },
      })
    ).id;
    const part = async (sku: string, name: string) =>
      (
        await prisma.catalogItem.create({
          data: {
            tenant_id: tenantId,
            sku,
            name,
            cost_price: 5,
            retail_price: 10,
          },
        })
      ).id;
    oilFilterId = await part('HIST-OF', 'Oil filter');
    sparkPlugId = await part('HIST-SP', 'Spark plug');
    wiperId = await part('HIST-WI', 'Wiper');
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  });

  let events: HistoryEvent[] = [];
  let nextCursor: string | null = null;
  const api = () => request(app.getHttpServer());
  const auth = { Authorization: '' };

  beforeAll(async () => {
    auth.Authorization = `Bearer ${authToken}`;
    const created = await api()
      .post('/api/purchase-orders')
      .set(auth)
      .send({
        vendorId,
        items: [
          { catalogItemId: oilFilterId, quantity: 8, unitCost: 4.5 },
          { catalogItemId: sparkPlugId, quantity: 2, unitCost: 10 },
        ],
      })
      .expect(201);
    const orderId: string = created.body.id;
    const lineOf = (catalogItemId: string): string =>
      (
        created.body.items as Array<{ id: string; catalog_item_id: string }>
      ).find((i) => i.catalog_item_id === catalogItemId)!.id;
    const oilFilterLine = lineOf(oilFilterId);
    const sparkPlugLine = lineOf(sparkPlugId);

    await api()
      .patch(`/api/purchase-orders/${orderId}/items/${oilFilterLine}`)
      .set(auth)
      .send({ quantity: 53, unitCost: 4.8 })
      .expect(200);
    await api()
      .post(`/api/purchase-orders/${orderId}/items`)
      .set(auth)
      .send({ items: [{ catalogItemId: wiperId, quantity: 4, unitCost: 3 }] })
      .expect(201);
    await api()
      .delete(`/api/purchase-orders/${orderId}/items/${sparkPlugLine}`)
      .set(auth)
      .expect(200);
    await api()
      .post(`/api/purchase-orders/${orderId}/mark-as-sent`)
      .set(auth)
      .expect(200);
    await api()
      .post(`/api/purchase-orders/${orderId}/receive`)
      .set(auth)
      .send({ items: [{ itemId: oilFilterLine, quantity: 20 }] })
      .expect(201);

    const history = await api()
      .get(`/api/purchase-orders/${orderId}/history`)
      .set(auth)
      .expect(200);
    events = history.body.data as HistoryEvent[];
    nextCursor = history.body.nextCursor;
  });

  const byType = (type: string) => events.find((e) => e.type === type)!;

  it('lists the events newest first, the quantity and price saved together in one step', () => {
    const types = events.map((e) => e.type);
    expect(types.slice(0, 6)).toEqual([
      'GOODS_RECEIVED',
      'ORDER_SENT',
      'ITEM_REMOVED',
      'ITEM_ADDED',
      'QUANTITY_CHANGED',
      'PRICE_CHANGED',
    ]);
    expect(types.slice(6).sort()).toEqual([
      'ITEM_ADDED',
      'ITEM_ADDED',
      'ORDER_CREATED',
    ]);
    expect(nextCursor).toBeNull();
  });

  it('shows the old and new quantity and unit cost of the changed line', () => {
    expect(byType('QUANTITY_CHANGED')).toMatchObject({
      from: '8',
      to: '53',
      itemLabel: 'HIST-OF · Oil filter',
    });
    expect(byType('PRICE_CHANGED')).toMatchObject({ from: '4.5', to: '4.8' });
  });

  it('records the goods receipt quantity and names a removed line', () => {
    expect(byType('GOODS_RECEIVED')).toMatchObject({ to: '20' });
    expect(byType('ITEM_REMOVED')).toMatchObject({
      itemLabel: 'HIST-SP · Spark plug',
    });
  });

  it('counts the send once and names the acting user on every event', () => {
    expect(events.filter((e) => e.type === 'ORDER_SENT')).toHaveLength(1);
    for (const event of events) {
      expect(event.actor?.userId).toEqual(expect.any(String));
    }
  });

  it('answers 404 for an order that does not exist in this tenant and site', async () => {
    await api()
      .get('/api/purchase-orders/00000000-0000-4000-8000-000000000000/history')
      .set(auth)
      .expect(404);
  });
});
