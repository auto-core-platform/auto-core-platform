import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  activateTestSite,
  runInTestSession,
  teardownTestSuite,
} from './helpers/role-session.js';
import {
  createPickBin,
  createStockedPart,
  salesPickFixtures,
} from './helpers/sales-pick-fixtures.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';

describe('A handed over sales order is closed (AUT-4530, spec case 21, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let token: string;
  let siteId: string;
  let bin: string;
  let itemId: string;
  let customerId: string;
  let orderId: string;
  let lineId: string;
  let deliveryNumber: string;

  const tenantPrisma = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const http = (method: 'post' | 'patch' | 'get', path: string) =>
    request(app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', `Bearer ${token}`);
  const { stockAt, createOrder } = salesPickFixtures({
    tenantPrisma,
    siteId: () => siteId,
    itemId: () => itemId,
    customerId: () => customerId,
    post: (path) => http('post', path),
  });
  const detail = async () =>
    (await http('get', `/sales-orders/${orderId}`).expect(200)).body;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'aut4530-delivered');
    token = createTestAuthToken(app.get(AuthService), tenant);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await activateTestSite(prisma, tenant, siteId);
    await prisma.tenant.update({
      where: { id: tenant.tenantId },
      data: { counter_collective_billing_enabled: true },
      select: { id: true },
    });
    await seedReadySellerAndAccountingProfile(tenantPrisma(), tenant.tenantId);
    customerId = (
      await seedInvoiceReadyCustomer(tenantPrisma(), tenant.tenantId)
    ).id;
    await tenantPrisma().customer.update({
      where: { id: customerId },
      data: { counter_collective_billing: true },
      select: { id: true },
    });
    bin = await createPickBin(tenantPrisma(), tenant.tenantId, siteId, 'R-12');
    itemId = await createStockedPart({
      tenantPrisma: tenantPrisma(),
      tenantId: tenant.tenantId,
      ledger: app.get(LedgerService),
      inSession: (fn) => runInTestSession(tenant, siteId, fn),
      binId: bin,
      skuPrefix: 'AUT4530',
    });
    const created = await createOrder(3);
    orderId = created.orderId;
    lineId = created.itemIds[0];
    await http('patch', `/sales-orders/${orderId}`)
      .send({ status: 'CONFIRMED' })
      .expect(200);
    expect((await detail()).handover_offered).toBe(true);
    const handover = await http('post', `/sales-orders/${orderId}/hand-over`)
      .set('Idempotency-Key', randomUUID())
      .send({})
      .expect(201);
    deliveryNumber = handover.body.delivery_number as string;
  });

  afterAll(async () => {
    await teardownTestSuite(app, prisma, tenant);
  });

  it('shows the delivery on the order and offers no second handover', async () => {
    expect(await detail()).toMatchObject({
      status: 'DELIVERED',
      invoice: null,
      handover_offered: false,
      delivery: { sales_order_id: orderId, delivery_number: deliveryNumber },
    });
  });

  const order = (path = '') => `/sales-orders/${orderId}${path}`;
  const PATHS: Array<[string, () => request.Test]> = [
    ['an invoice', () => http('post', order('/create-invoice')).send({})],
    [
      'a partial invoice',
      () => http('post', order('/create-partial-invoice')).send({}),
    ],
    [
      'a cancellation',
      () => http('post', order('/cancel')).send({ reason: 'Falsch' }),
    ],
    [
      'a line change',
      () =>
        http('patch', order()).send({
          items: [
            {
              id: lineId,
              catalog_item_id: itemId,
              description: 'Pick part',
              quantity: 1,
              unit_price: 10,
              tax_rate: 20,
            },
          ],
        }),
    ],
    [
      'another site',
      () => http('patch', order()).send({ siteId: randomUUID() }),
    ],
    [
      'another status',
      () => http('patch', order()).send({ status: 'COMPLETED' }),
    ],
    ['a pick', () => http('post', order('/picks')).send({})],
    ['a pick release', () => http('post', order('/release-picks')).send({})],
    [
      'a down payment',
      () =>
        http('post', '/down-payments').send({
          salesOrderId: orderId,
          percent: 50,
        }),
    ],
    ['the checkout', () => http('get', order('/checkout'))],
  ];

  it.each(PATHS)('refuses %s and changes nothing', async (_name, send) => {
    const res = await send().expect(409);

    expect(res.body.code).toBe('SALES_ORDER_ALREADY_DELIVERED');
    const stored = await tenantPrisma().salesOrder.findFirstOrThrow({
      where: { id: orderId },
      include: { items: true, invoice: true },
    });
    expect(stored).toMatchObject({
      status: 'DELIVERED',
      site_id: siteId,
      invoice: null,
    });
    expect(stored.items.map((item) => Number(item.quantity))).toEqual([3]);
    expect(await stockAt(bin)).toEqual({ onHand: 2, reserved: 0 });
  });

  it('keeps the notes editable', async () => {
    const res = await http('patch', order())
      .send({ notes: 'Rückruf im Frühjahr' })
      .expect(200);

    expect(res.body).toMatchObject({
      status: 'DELIVERED',
      notes: 'Rückruf im Frühjahr',
    });
  });

  it('can be set to delivered by no status change', async () => {
    const { orderId: open } = await createOrder(1);

    await http('patch', `/sales-orders/${open}`)
      .send({ status: 'DELIVERED' })
      .expect(400);
  });
});
