import { jest } from '@jest/globals';
import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';

import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { TypstRenderer } from '../src/pdf-typst/typst-renderer.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  purgeTestInventoryTransactions,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Purchase order changed after sending (e2e, AUT-3294)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantId: string;
  let vendorId: string;
  let oilFilterId: string;
  let sparkPlugId: string;
  let wiperId: string;
  const auth = { Authorization: '' };
  const api = () => request(app.getHttpServer());
  const env = { ...process.env };
  let render: jest.SpiedFunction<TypstRenderer['render']>;

  beforeAll(async () => {
    process.env.NOTIFICATION_EMAIL_MODE = 'fake';
    process.env.NOTIFICATION_EMAIL_FROM_ADDRESS = 'noreply@acp.example';
    app = await createE2eApp();
    render = jest
      .spyOn(app.get(TypstRenderer), 'render')
      .mockResolvedValue(Buffer.from('%PDF'));
    basePrisma = app.get<PrismaService>(PrismaService);
    const testTenant = await createTestTenant(basePrisma);
    tenantId = testTenant.tenantId;
    const prisma = createTenantAwarePrisma(basePrisma, tenantId);
    auth.Authorization = `Bearer ${createTestAuthToken(app.get(AuthService), testTenant)}`;
    await purgeTestInventoryTransactions(basePrisma, tenantId);

    vendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenantId,
          name: 'Change Vendor',
          email: 'orders@vendor.test',
          account_number: 'CHG001',
        },
      })
    ).id;
    const part = async (sku: string) =>
      (
        await prisma.catalogItem.create({
          data: {
            tenant_id: tenantId,
            sku,
            name: sku,
            cost_price: 5,
            retail_price: 10,
          },
        })
      ).id;
    oilFilterId = await part('CHG-OF');
    sparkPlugId = await part('CHG-SP');
    wiperId = await part('CHG-WI');
  });

  afterAll(async () => {
    render?.mockRestore();
    process.env = env;
    if (tenantId) await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  });

  async function sentOrder() {
    const created = await api()
      .post('/api/purchase-orders')
      .set(auth)
      .send({
        vendorId,
        items: [
          { catalogItemId: oilFilterId, quantity: 55, unitCost: 4.5 },
          { catalogItemId: sparkPlugId, quantity: 2, unitCost: 10 },
        ],
      })
      .expect(201);
    const id: string = created.body.id;
    const lineOf = (catalogItemId: string): string =>
      (
        created.body.items as Array<{ id: string; catalog_item_id: string }>
      ).find((i) => i.catalog_item_id === catalogItemId)!.id;
    await api()
      .post(`/api/purchase-orders/${id}/send`)
      .set(auth)
      .send({})
      .expect(200);
    return {
      id,
      oilLine: lineOf(oilFilterId),
      sparkLine: lineOf(sparkPlugId),
    };
  }

  const pending = async (id: string) =>
    (await api().get(`/api/purchase-orders/${id}`).set(auth).expect(200)).body
      .supplier_change_pending as boolean;

  const historyTypes = async (id: string) =>
    (
      (
        await api()
          .get(`/api/purchase-orders/${id}/history`)
          .set(auth)
          .expect(200)
      ).body.data as { type: string; occurredAt: string }[]
    ).map((event) => event.type);

  const resend = (id: string) =>
    api()
      .post(`/api/purchase-orders/${id}/send`)
      .set(auth)
      .send({ resend: true });

  const lastDocument = () => JSON.stringify(render.mock.calls.at(-1)![0]);

  it('WHEN a sent order is changed THEN it is pending, goes out as a change with marked lines and clears', async () => {
    const order = await sentOrder();
    expect(await pending(order.id)).toBe(false);

    await api()
      .patch(`/api/purchase-orders/${order.id}/items/${order.oilLine}`)
      .set(auth)
      .send({ quantity: 10 })
      .expect(200);
    await api()
      .delete(`/api/purchase-orders/${order.id}/items/${order.sparkLine}`)
      .set(auth)
      .expect(200);
    await api()
      .post(`/api/purchase-orders/${order.id}/items`)
      .set(auth)
      .send({ items: [{ catalogItemId: wiperId, quantity: 4, unitCost: 3 }] })
      .expect(201);
    expect(await pending(order.id)).toBe(true);

    await resend(order.id).expect(200);

    const document = lastDocument();
    expect(document).toContain('Änderung zu Bestellung');
    expect(document).toContain('CHG-OF – GEÄNDERT (Menge bisher 55)');
    expect(document).toContain('CHG-SP – ENTFÄLLT');
    expect(document).toContain('CHG-WI – NEU');
    expect(await pending(order.id)).toBe(false);
    expect(await historyTypes(order.id)).toContain('CHANGE_SENT');

    // Nothing is pending any more: sent once more it is the order, not the change again.
    await resend(order.id).expect(200);
    expect(lastDocument()).not.toContain('Änderung zu');
    expect(lastDocument()).not.toContain('Menge bisher');
    expect(await historyTypes(order.id)).toContain('ORDER_RESENT');

    // A later change is reported against what the supplier has now, not against the first order.
    await api()
      .patch(`/api/purchase-orders/${order.id}/items/${order.oilLine}`)
      .set(auth)
      .send({ quantity: 12 })
      .expect(200);
    await resend(order.id).expect(200);
    expect(lastDocument()).toContain('Menge bisher 10');
    expect(lastDocument()).not.toContain('CHG-WI – NEU');
  });

  it('WHEN an unchanged sent order is sent again THEN it goes out as the order and the history dates it', async () => {
    const order = await sentOrder();

    await resend(order.id).expect(200);

    expect(lastDocument()).not.toContain('Änderung zu');
    expect(await historyTypes(order.id)).toContain('ORDER_RESENT');
  });

  it('WHEN the supplier was told by phone THEN the hint clears, and a second note is refused', async () => {
    const order = await sentOrder();
    await api()
      .patch(`/api/purchase-orders/${order.id}/items/${order.oilLine}`)
      .set(auth)
      .send({ quantity: 10 })
      .expect(200);

    await api()
      .post(`/api/purchase-orders/${order.id}/supplier-informed`)
      .set(auth)
      .expect(200);

    expect(await pending(order.id)).toBe(false);
    expect(await historyTypes(order.id)).toContain(
      'SUPPLIER_INFORMED_BY_PHONE',
    );
    const again = await api()
      .post(`/api/purchase-orders/${order.id}/supplier-informed`)
      .set(auth)
      .expect(409);
    expect(again.body.code).toBe('PURCHASE_ORDER_NOTHING_TO_REPORT');
  });

  it('WHEN a sent order is cancelled THEN the supplier can be sent the cancellation', async () => {
    const order = await sentOrder();
    await api()
      .post(`/api/purchase-orders/${order.id}/cancel`)
      .set(auth)
      .send({ reason: 'not needed' })
      .expect(200);
    expect(await pending(order.id)).toBe(true);

    await resend(order.id).expect(200);

    expect(lastDocument()).toContain('Storno zu Bestellung');
    expect(lastDocument()).toContain('STORNIERT: 55');
    expect(await pending(order.id)).toBe(false);
    expect(await historyTypes(order.id)).toContain('CANCELLATION_SENT');
    const again = await resend(order.id).expect(409);
    expect(again.body.code).toBe('PURCHASE_ORDER_RESEND_NOT_ALLOWED');
  });

  it('WHEN a first send arrives for an already sent order THEN nothing goes out again (AUT-3290)', async () => {
    const order = await sentOrder();
    const mails = render.mock.calls.length;

    await api()
      .post(`/api/purchase-orders/${order.id}/send`)
      .set(auth)
      .send({})
      .expect(400);

    expect(render.mock.calls.length).toBe(mails);
  });

  it('does not find an order of another tenant', async () => {
    const order = await sentOrder();
    const other = await createTestTenant(basePrisma);
    try {
      await api()
        .post(`/api/purchase-orders/${order.id}/supplier-informed`)
        .set({
          Authorization: `Bearer ${createTestAuthToken(app.get(AuthService), other)}`,
        })
        .expect(404);
    } finally {
      await cleanupTestTenantGraph(basePrisma, other.tenantId);
    }
  });
});
