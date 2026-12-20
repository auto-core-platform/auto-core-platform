import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';

import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  purgeTestInventoryTransactions,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

interface HistoryEvent {
  type: string;
  reason: string | null;
  afterSent: boolean;
  to: string | null;
  actor: {
    userId: string | null;
    isSystem: boolean;
    name: string | null;
  } | null;
}

describe('Purchase order cancel (e2e, AUT-2575)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantId: string;
  let vendorId: string;
  let oilFilterId: string;
  let sparkPlugId: string;
  const auth = { Authorization: '' };
  let accountingAuth = '';
  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get<PrismaService>(PrismaService);
    const testTenant = await createTestTenant(basePrisma);
    tenantId = testTenant.tenantId;
    const prisma = createTenantAwarePrisma(basePrisma, tenantId);
    auth.Authorization = `Bearer ${createTestAuthToken(app.get(AuthService), testTenant)}`;
    accountingAuth = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      testTenant,
      'ACCOUNTING',
    );
    await purgeTestInventoryTransactions(basePrisma, tenantId);
    vendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenantId,
          name: 'Cancel Vendor',
          email: 'cancel@vendor.test',
          account_number: 'CAN001',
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
    oilFilterId = await part('CAN-OF', 'Oil filter');
    sparkPlugId = await part('CAN-SP', 'Spark plug');
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  });

  type Line = { id: string; catalog_item_id: string };
  const createSent = async (
    lines: Array<{ catalogItemId: string; quantity: number }>,
  ) => {
    const created = await api()
      .post('/api/purchase-orders')
      .set(auth)
      .send({
        vendorId,
        items: lines.map((l) => ({ ...l, unitCost: 4 })),
      })
      .expect(201);
    await api()
      .post(`/api/purchase-orders/${created.body.id}/mark-as-sent`)
      .set(auth)
      .expect(200);
    return {
      id: created.body.id as string,
      number: created.body.order_number as string,
      lines: created.body.items as Line[],
    };
  };
  const cancel = (id: string, body: object, as: string = auth.Authorization) =>
    api()
      .post(`/api/purchase-orders/${id}/cancel`)
      .set('Authorization', as)
      .send(body);
  const history = async (id: string) =>
    (
      await api()
        .get(`/api/purchase-orders/${id}/history`)
        .set(auth)
        .expect(200)
    ).body.data as HistoryEvent[];

  it('WHEN a sent order is cancelled with a reason THEN it is CANCELLED, the history has the reason and user, and it stays in the list (filter CANCELLED)', async () => {
    const po = await createSent([{ catalogItemId: oilFilterId, quantity: 4 }]);

    const res = await cancel(po.id, {
      reason: '  Lieferant liefert nicht mehr ',
    }).expect(200);
    expect(res.body.status).toBe('CANCELLED');

    const events = await history(po.id);
    expect(events[0]).toMatchObject({
      type: 'ORDER_CANCELLED',
      reason: 'Lieferant liefert nicht mehr',
    });
    expect(events[0]?.actor).toMatchObject({
      userId: expect.any(String),
      isSystem: false,
    });

    const list = await api()
      .get('/api/purchase-orders')
      .query({ status: 'CANCELLED' })
      .set(auth)
      .expect(200);
    expect(
      (list.body.data as Array<{ order_number: string }>).map(
        (o) => o.order_number,
      ),
    ).toContain(po.number);
    const open = await api()
      .get('/api/purchase-orders')
      .query({ status: 'open' })
      .set(auth)
      .expect(200);
    expect(
      (open.body.data as Array<{ order_number: string }>).map(
        (o) => o.order_number,
      ),
    ).not.toContain(po.number);
  });

  it('WHEN the reason is missing or blank THEN 400 and the order stays SENT', async () => {
    const po = await createSent([{ catalogItemId: oilFilterId, quantity: 1 }]);
    await cancel(po.id, {}).expect(400);
    await cancel(po.id, { reason: '   ' }).expect(400);
    const detail = await api()
      .get(`/api/purchase-orders/${po.id}`)
      .set(auth)
      .expect(200);
    expect(detail.body.status).toBe('SENT');
  });

  it('WHEN the last line of a sent order is deleted THEN 409 PURCHASE_ORDER_LAST_ITEM_USE_CANCEL and the status stays SENT (no silent DRAFT)', async () => {
    const po = await createSent([{ catalogItemId: oilFilterId, quantity: 2 }]);
    const res = await api()
      .delete(`/api/purchase-orders/${po.id}/items/${po.lines[0].id}`)
      .set(auth)
      .expect(409);
    expect(res.body.code).toBe('PURCHASE_ORDER_LAST_ITEM_USE_CANCEL');
    const detail = await api()
      .get(`/api/purchase-orders/${po.id}`)
      .set(auth)
      .expect(200);
    expect(detail.body.status).toBe('SENT');
    expect(detail.body.items).toHaveLength(1);
  });

  it('WHEN a sent order is deleted THEN 409 and number and history remain; also for a draft that was sent (sent_at set)', async () => {
    const po = await createSent([{ catalogItemId: oilFilterId, quantity: 1 }]);
    const res = await api()
      .delete(`/api/purchase-orders/${po.id}`)
      .set(auth)
      .expect(409);
    expect(res.body.code).toBe('PURCHASE_ORDER_SENT_USE_CANCEL');

    await createTenantAwarePrisma(
      basePrisma,
      tenantId,
    ).purchaseOrder.updateMany({
      where: { id: po.id, tenant_id: tenantId },
      data: { status: 'DRAFT' },
    });
    await api().delete(`/api/purchase-orders/${po.id}`).set(auth).expect(409);
    await api().get(`/api/purchase-orders/${po.id}`).set(auth).expect(200);
  });

  it('WHEN a partly delivered order gets "Rest stornieren" THEN CANCELLED and the goods receipt stays', async () => {
    const po = await createSent([
      { catalogItemId: oilFilterId, quantity: 10 },
      { catalogItemId: sparkPlugId, quantity: 5 },
    ]);
    const oilLine = po.lines.find((l) => l.catalog_item_id === oilFilterId)!;
    await api()
      .post(`/api/purchase-orders/${po.id}/receive`)
      .set(auth)
      .send({ items: [{ itemId: oilLine.id, quantity: 4 }] })
      .expect(201);

    const res = await cancel(po.id, { reason: 'Rest entfällt' }).expect(200);
    expect(res.body.status).toBe('CANCELLED');
    const received = (
      res.body.items as Array<{
        catalog_item_id: string;
        quantity_received: string | number;
      }>
    ).find((i) => i.catalog_item_id === oilFilterId);
    expect(Number(received?.quantity_received)).toBe(4);
    const receipts = await api()
      .get(`/api/purchase-orders/${po.id}/receipts`)
      .set(auth)
      .expect(200);
    expect(receipts.body).toHaveLength(1);
  });

  it('WHEN goods receipt, line changes or a delivery date are attempted on a cancelled order THEN 409', async () => {
    const po = await createSent([
      { catalogItemId: oilFilterId, quantity: 3 },
      { catalogItemId: sparkPlugId, quantity: 3 },
    ]);
    await cancel(po.id, { reason: 'Fehlbestellung' }).expect(200);
    const line = po.lines[0];

    await api()
      .post(`/api/purchase-orders/${po.id}/receive`)
      .set(auth)
      .send({ items: [{ itemId: line.id, quantity: 1 }] })
      .expect(409);
    await api()
      .patch(`/api/purchase-orders/${po.id}/items/${line.id}`)
      .set(auth)
      .send({ quantity: 9 })
      .expect(409);
    await api()
      .delete(`/api/purchase-orders/${po.id}/items/${line.id}`)
      .set(auth)
      .expect(409);
    await api()
      .post(`/api/purchase-orders/${po.id}/items`)
      .set(auth)
      .send({ items: [{ catalogItemId: oilFilterId, quantity: 1 }] })
      .expect(409);
    await api()
      .patch(`/api/purchase-orders/${po.id}`)
      .set(auth)
      .send({
        expectedDeliveryDate: new Date(Date.now() + 14 * 86_400_000)
          .toISOString()
          .slice(0, 10),
      })
      .expect(409);
    await cancel(po.id, { reason: 'nochmal' }).expect(409);
  });

  it('WHEN a draft is cancelled THEN 409 (drafts are deleted, not cancelled)', async () => {
    const created = await api()
      .post('/api/purchase-orders')
      .set(auth)
      .send({ vendorId, items: [{ catalogItemId: oilFilterId, quantity: 1 }] })
      .expect(201);
    const res = await cancel(created.body.id, { reason: 'x' }).expect(409);
    expect(res.body.code).toBe('PURCHASE_ORDER_CANCEL_NOT_ALLOWED');
    await api()
      .delete(`/api/purchase-orders/${created.body.id}`)
      .set(auth)
      .expect(200);
  });

  it('WHEN a quantity is changed after the send THEN the history marks it as changed after sending', async () => {
    const po = await createSent([
      { catalogItemId: oilFilterId, quantity: 5 },
      { catalogItemId: sparkPlugId, quantity: 5 },
    ]);
    await api()
      .patch(`/api/purchase-orders/${po.id}/items/${po.lines[0].id}`)
      .set(auth)
      .send({ quantity: 6 })
      .expect(200);
    const events = await history(po.id);
    expect(events.find((e) => e.type === 'QUANTITY_CHANGED')).toMatchObject({
      afterSent: true,
      to: '6',
    });
  });

  it('WHEN the role is ACCOUNTING THEN cancel is 403 and the order stays SENT', async () => {
    const po = await createSent([{ catalogItemId: oilFilterId, quantity: 1 }]);
    await cancel(po.id, { reason: 'x' }, accountingAuth).expect(403);
    const detail = await api()
      .get(`/api/purchase-orders/${po.id}`)
      .set(auth)
      .expect(200);
    expect(detail.body.status).toBe('SENT');
  });

  it('WHEN searching by a part number of a line THEN the order is found', async () => {
    const po = await createSent([{ catalogItemId: sparkPlugId, quantity: 1 }]);
    const handshake = await api()
      .post('/api/auth/scope-context')
      .set(auth)
      .expect(200);
    const list = await api()
      .get('/api/purchase-orders')
      .query({ pagination: 'cursor', search: 'CAN-SP' })
      .set(auth)
      .set(SCOPE_CONTEXT_HEADER, handshake.body.scopeContext as string)
      .expect(200);
    expect(
      (list.body.data as Array<{ order_number: string }>).map(
        (o) => o.order_number,
      ),
    ).toContain(po.number);
  });
});
