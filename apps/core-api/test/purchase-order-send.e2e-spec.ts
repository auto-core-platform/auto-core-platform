import { jest } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { EmailProviderResolver } from '../src/notifications/email/email-provider.resolver.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  purgeTestInventoryTransactions,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Purchase order e-mail dispatch (e2e, AUT-3290)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let vendorId: string;
  let catalogItemId: string;
  const auth = { Authorization: '' };
  const savedEnv = { ...process.env };
  const deliver = jest.fn<() => Promise<{ providerMessageId: string }>>();
  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    process.env.NOTIFICATION_EMAIL_MODE = 'fake';
    process.env.NOTIFICATION_EMAIL_FROM_ADDRESS = 'noreply@acp.example';
    app = await createE2eApp();
    jest
      .spyOn(app.get(EmailProviderResolver), 'resolve')
      .mockReturnValue({ send: deliver } as never);
    basePrisma = app.get<PrismaService>(PrismaService);
    const testTenant = await createTestTenant(basePrisma);
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    auth.Authorization = `Bearer ${createTestAuthToken(app.get(AuthService), testTenant)}`;
    await purgeTestInventoryTransactions(basePrisma, tenantId);
    vendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenantId,
          name: 'Send Vendor',
          email: 'send@vendor.test',
          account_number: 'SND001',
        },
      })
    ).id;
    catalogItemId = (
      await prisma.catalogItem.create({
        data: {
          tenant_id: tenantId,
          sku: 'SND-OF',
          name: 'Oil filter',
          cost_price: 5,
          retail_price: 10,
        },
      })
    ).id;
  });

  beforeEach(() => {
    deliver.mockReset();
    deliver.mockResolvedValue({ providerMessageId: 'm1' });
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
    process.env = savedEnv;
  });

  const createDraft = async () => {
    const created = await api()
      .post('/api/purchase-orders')
      .set(auth)
      .send({ vendorId, items: [{ catalogItemId, quantity: 2, unitCost: 4 }] })
      .expect(201);
    return created.body.id as string;
  };
  const send = (id: string) =>
    api().post(`/api/purchase-orders/${id}/send`).set(auth).send({});

  it('WHEN two requests send the same draft at once THEN one e-mail leaves and the other gets 409', async () => {
    const id = await createDraft();
    let finishDelivery: () => void = () => {};
    let deliveryStarted: () => void = () => {};
    const started = new Promise<void>((resolve) => (deliveryStarted = resolve));
    deliver.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishDelivery = () => resolve({ providerMessageId: 'm1' });
          deliveryStarted();
        }),
    );

    const first = send(id).then((res) => res);
    await started;
    const second = await send(id).expect(409);
    expect(second.body.code).toBe('PURCHASE_ORDER_SEND_IN_PROGRESS');
    finishDelivery();

    const sent = await first;
    expect(sent.status).toBe(200);
    expect(sent.body.status).toBe('SENT');
    expect(deliver).toHaveBeenCalledTimes(1);
    await send(id).expect(400);
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it('WHEN the delivery fails THEN the order stays a draft and can be sent again', async () => {
    const id = await createDraft();
    deliver.mockRejectedValueOnce(new Error('provider down'));

    const failed = await send(id).expect(422);
    expect(failed.body.code).toBe('PURCHASE_ORDER_EMAIL_NOT_DELIVERED');
    const draft = await api()
      .get(`/api/purchase-orders/${id}`)
      .set(auth)
      .expect(200);
    expect(draft.body.status).toBe('DRAFT');

    const retried = await send(id).expect(200);
    expect(retried.body.status).toBe('SENT');
    expect(deliver).toHaveBeenCalledTimes(2);
  });

  it('WHEN a remark is saved on a draft THEN the e-mail carries it with site address and contact, and it stays on the order (AUT-3299)', async () => {
    const id = await createDraft();
    const order = await prisma.purchaseOrder.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });
    await prisma.site.updateMany({
      where: { id: order.site_id!, tenant_id: tenantId },
      data: {
        name: 'Graz',
        address_street: 'Annenstraße 2',
        address_zip: '8020',
        address_city: 'Graz',
      },
    });

    const saved = await api()
      .patch(`/api/purchase-orders/${id}`)
      .set(auth)
      .send({ supplierNote: 'bitte vor 10 Uhr' })
      .expect(200);
    expect(saved.body.supplier_note).toBe('bitte vor 10 Uhr');
    expect(saved.body.site).toMatchObject({ address_city: 'Graz' });

    await send(id).expect(200);
    const [[mail]] = deliver.mock.calls as unknown as [[{ text: string }]];
    expect(mail.text).toContain(
      'Lieferadresse: Graz, Annenstraße 2, 8020 Graz',
    );
    expect(mail.text).toContain('Bemerkung: bitte vor 10 Uhr');
    expect(mail.text).toContain('Ansprechpartner: e2e-');

    await api()
      .patch(`/api/purchase-orders/${id}`)
      .set(auth)
      .send({ supplierNote: 'zu spät' })
      .expect(409);
    const after = await api()
      .get(`/api/purchase-orders/${id}`)
      .set(auth)
      .expect(200);
    expect(after.body.supplier_note).toBe('bitte vor 10 Uhr');
  });

  it('WHEN another tenant writes a remark THEN it gets 404 and nothing changes (AUT-3299)', async () => {
    const id = await createDraft();
    const other = await createTestTenant(basePrisma);
    try {
      await api()
        .patch(`/api/purchase-orders/${id}`)
        .set({
          Authorization: `Bearer ${createTestAuthToken(app.get(AuthService), other)}`,
        })
        .send({ supplierNote: 'fremd' })
        .expect(404);
    } finally {
      await cleanupTestTenantGraph(basePrisma, other.tenantId);
    }
    const order = await prisma.purchaseOrder.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });
    expect(order.supplier_note).toBeNull();
  });
});
