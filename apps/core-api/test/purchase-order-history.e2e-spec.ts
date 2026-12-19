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
  actor: { userId: string | null; name: string | null } | null;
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
    await basePrisma.user.update({
      where: { firebaseUid: testTenant.firebaseUid },
      data: { firstName: 'Anna', lastName: 'Huber' },
    });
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
  let historyOrderId = '';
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
    historyOrderId = orderId;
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

  it('AUT-2558: names the actor by display name and exposes no e-mail', () => {
    for (const event of events) {
      expect(event.actor?.name).toBe('Anna Huber');
    }
    expect(JSON.stringify(events)).not.toContain('@');
    expect(events.every((e) => !('email' in (e.actor ?? {})))).toBe(true);
  });

  it('AUT-2558: the goods receipt list names who received, no e-mail', async () => {
    const receipts = await api()
      .get(`/api/purchase-orders/${historyOrderId}/receipts`)
      .set({ Authorization: `Bearer ${authToken}` })
      .expect(200);
    expect(JSON.stringify(receipts.body)).not.toContain('@');
    const list = receipts.body as {
      received_by: { name: string | null } | null;
    }[];
    expect(list.length).toBeGreaterThan(0);
    for (const receipt of list) {
      expect(receipt.received_by?.name).toBe('Anna Huber');
    }
  });

  describe('line order (AUT-1572)', () => {
    const lineIds = (body: { items: Array<{ id: string }> }): string[] =>
      body.items.map((i) => i.id);

    it('keeps the entry order after quantity and price edits and when lines are added', async () => {
      const created = await api()
        .post('/api/purchase-orders')
        .set(auth)
        .send({
          vendorId,
          items: [
            { catalogItemId: oilFilterId, quantity: 1, unitCost: 4 },
            { catalogItemId: sparkPlugId, quantity: 2, unitCost: 5 },
            { catalogItemId: wiperId, quantity: 3, unitCost: 6 },
          ],
        })
        .expect(201);
      const orderId: string = created.body.id;
      const entryOrder = [oilFilterId, sparkPlugId, wiperId];
      const catalogOrder = (body: {
        items: Array<{ catalog_item_id: string }>;
      }) => body.items.map((i) => i.catalog_item_id);
      expect(catalogOrder(created.body)).toEqual(entryOrder);
      const expectedIds = lineIds(created.body);
      const middle = expectedIds[1];

      const detail = async () =>
        (
          await api()
            .get(`/api/purchase-orders/${orderId}`)
            .set(auth)
            .expect(200)
        ).body;

      const quantityResponse = await api()
        .patch(`/api/purchase-orders/${orderId}/items/${middle}`)
        .set(auth)
        .send({ quantity: 9 })
        .expect(200);
      expect(lineIds(quantityResponse.body)).toEqual(expectedIds);
      expect(lineIds(await detail())).toEqual(expectedIds);

      const priceResponse = await api()
        .patch(`/api/purchase-orders/${orderId}/items/${middle}`)
        .set(auth)
        .send({ unitCost: 7.5 })
        .expect(200);
      expect(lineIds(priceResponse.body)).toEqual(expectedIds);
      expect(lineIds(await detail())).toEqual(expectedIds);

      const itemsResponse = await api()
        .get(`/api/purchase-orders/${orderId}/items`)
        .set(auth)
        .expect(200);
      expect(
        (itemsResponse.body as Array<{ id: string }>).map((i) => i.id),
      ).toEqual(expectedIds);

      const extra = async (sku: string) =>
        (
          await createTenantAwarePrisma(
            basePrisma,
            tenantId,
          ).catalogItem.create({
            data: {
              tenant_id: tenantId,
              sku,
              name: sku,
              cost_price: 5,
              retail_price: 10,
            },
          })
        ).id;
      const firstNew = await extra('HIST-N1');
      const secondNew = await extra('HIST-N2');
      const added = await api()
        .post(`/api/purchase-orders/${orderId}/items`)
        .set(auth)
        .send({
          items: [
            { catalogItemId: firstNew, quantity: 1, unitCost: 4 },
            { catalogItemId: secondNew, quantity: 1, unitCost: 6 },
          ],
        })
        .expect(201);
      expect(lineIds(added.body).slice(0, 3)).toEqual(expectedIds);
      expect(catalogOrder(added.body).slice(3)).toEqual([firstNew, secondNew]);
      expect(lineIds(await detail())).toEqual(lineIds(added.body));
    });
  });

  it('answers 404 for an order that does not exist in this tenant and site', async () => {
    await api()
      .get('/api/purchase-orders/00000000-0000-4000-8000-000000000000/history')
      .set(auth)
      .expect(404);
  });
});
