import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TenantMemberRole } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SalesPickService } from '../src/sales/sales-order/sales-pick.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  createPickBin,
  createStockedPart,
  salesPickFixtures,
} from './helpers/sales-pick-fixtures.js';
import {
  activateTestSite,
  createRoleBearer,
  runInTestSession,
  teardownTestSuite,
} from './helpers/role-session.js';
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

describe('Cancelling a sales order without an invoice (AUT-3360, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: LedgerService;
  let picks: SalesPickService;
  let tenant: TestTenantResult;
  let otherTenant: TestTenantResult;
  let token: string;
  let otherToken: string;
  let siteId: string;
  let binR12: string;
  let itemId = '';
  let customerId: string;

  const tenantPrisma = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const inSession = <T>(fn: () => T) => runInTestSession(tenant, siteId, fn);
  const http = (
    method: 'post' | 'patch' | 'get',
    path: string,
    bearer = token,
  ) =>
    request(app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', `Bearer ${bearer}`);

  const { stockAt, komId, createOrder } = salesPickFixtures({
    tenantPrisma,
    siteId: () => siteId,
    itemId: () => itemId,
    customerId: () => customerId,
    post: (path) => http('post', path),
  });

  const cancel = (
    orderId: string,
    body: object = { reason: 'Kunde braucht die Teile nicht' },
    bearer = token,
  ) => http('post', `/sales-orders/${orderId}/cancel`, bearer).send(body);

  const orderRow = (orderId: string) =>
    tenantPrisma().salesOrder.findFirstOrThrow({ where: { id: orderId } });

  /** A confirmed order of 3 with `picked` units on the pick location. */
  async function confirmedOrder(picked = 0) {
    const created = await createOrder(3);
    await http('patch', `/sales-orders/${created.orderId}`)
      .send({ status: 'CONFIRMED' })
      .expect(200);
    if (picked > 0) {
      await inSession(() =>
        picks.pick({
          orderId: created.orderId,
          itemId: created.itemIds[0],
          quantity: picked,
        }),
      );
    }
    return { orderId: created.orderId, lineId: created.itemIds[0] };
  }

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ledger = app.get(LedgerService);
    picks = app.get(SalesPickService);
    tenant = await createTestTenant(prisma, 'aut3360');
    otherTenant = await createTestTenant(prisma, 'aut3360-other');
    token = createTestAuthToken(app.get(AuthService), tenant);
    otherToken = createTestAuthToken(app.get(AuthService), otherTenant);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await activateTestSite(prisma, tenant, siteId);
    await activateTestSite(
      prisma,
      otherTenant,
      await resolveTestMainSiteId(prisma, otherTenant.tenantId),
    );
    binR12 = await createPickBin(
      tenantPrisma(),
      tenant.tenantId,
      siteId,
      'R-12',
    );
    await seedReadySellerAndAccountingProfile(tenantPrisma(), tenant.tenantId);
    customerId = (
      await seedInvoiceReadyCustomer(tenantPrisma(), tenant.tenantId)
    ).id;
  });

  afterAll(async () => {
    await teardownTestSuite(app, prisma, otherTenant);
    await teardownTestSuite(app, prisma, tenant);
  });

  /** A fresh article per test (its ledger starts clean) with 5 units in R-12. */
  beforeEach(async () => {
    itemId = await createStockedPart({
      tenantPrisma: tenantPrisma(),
      tenantId: tenant.tenantId,
      ledger,
      inSession,
      binId: binR12,
      skuPrefix: 'AUT3360',
    });
  });

  it('cancels a picked order, returns the parts to their bin and keeps the lines and the reason', async () => {
    const { orderId, lineId } = await confirmedOrder(3);

    const res = await cancel(orderId, { reason: '  Kunde hat abgesagt  ' })
      .expect(200);

    expect(res.body).toMatchObject({
      status: 'CANCELLED',
      cancel_reason: 'Kunde hat abgesagt',
      total_amount: '30',
      items: [{ id: lineId, quantity: '3', picked_quantity: '0' }],
    });
    expect(res.body.cancelled_at).toEqual(expect.any(String));
    expect(await stockAt(binR12)).toEqual({ onHand: 5, reserved: 0 });
    const kom = await komId();
    expect(await stockAt(kom)).toEqual({ onHand: 0, reserved: 0 });
    expect(
      await inSession(async () => [
        await ledger.verifyLedgerIntegrity(itemId, binR12),
        await ledger.verifyLedgerIntegrity(itemId, kom),
      ]),
    ).toEqual([true, true]);
  });

  it('cancels a draft too', async () => {
    const { orderId } = await createOrder(1);

    await cancel(orderId).expect(200);

    expect((await orderRow(orderId)).status).toBe('CANCELLED');
  });

  it('leaves the cancelled order out of "open" and lists it under its own status', async () => {
    const open = await confirmedOrder();
    const gone = await confirmedOrder();
    await cancel(gone.orderId).expect(200);
    const ids = async (status: string) =>
      (
        await http(
          'get',
          `/sales-orders?status=${status}&pageSize=100`,
        ).expect(200)
      ).body.data.map((order: { id: string }) => order.id) as string[];

    const openIds = await ids('DRAFT,CONFIRMED,IN_PROGRESS,COMPLETED');
    const cancelledIds = await ids('CANCELLED');

    expect(openIds).toContain(open.orderId);
    expect(openIds).not.toContain(gone.orderId);
    expect(cancelledIds).toContain(gone.orderId);
    expect(cancelledIds).not.toContain(open.orderId);
  });

  it('takes no further step once cancelled, but keeps notes editable', async () => {
    const { orderId, lineId } = await confirmedOrder();
    await cancel(orderId).expect(200);

    expect((await cancel(orderId).expect(409)).body.code).toBe(
      'SALES_ORDER_CANCELLED',
    );
    await http('patch', `/sales-orders/${orderId}`)
      .send({ status: 'CONFIRMED' })
      .expect(400);
    const lines = await http('patch', `/sales-orders/${orderId}`)
      .send({ items: [] })
      .expect(409);
    expect(lines.body.code).toBe('SALES_ORDER_CANCELLED');
    const invoice = await http(
      'post',
      `/sales-orders/${orderId}/create-invoice`,
    ).expect(409);
    expect(invoice.body.code).toBe('SALES_ORDER_CANCELLED');
    const picked = await inSession(() =>
      picks.pick({ orderId, itemId: lineId, quantity: 1 }),
    ).catch((error: { getResponse: () => { code: string } }) => error);
    expect(
      (picked as { getResponse: () => { code: string } }).getResponse().code,
    ).toBe('SALES_ORDER_CANCELLED');
    expect(await stockAt(binR12)).toEqual({ onHand: 5, reserved: 0 });
    await http('patch', `/sales-orders/${orderId}`)
      .send({ notes: 'Rückruf im Frühjahr' })
      .expect(200);
  });

  it('cannot be set to cancelled by PATCH, which would skip reason and stock', async () => {
    const { orderId } = await confirmedOrder(1);

    await http('patch', `/sales-orders/${orderId}`)
      .send({ status: 'CANCELLED' })
      .expect(400);

    expect((await orderRow(orderId)).status).toBe('CONFIRMED');
    expect(await stockAt(await komId())).toEqual({ onHand: 1, reserved: 1 });
  });

  it.each([
    ['missing', {}],
    ['blank', { reason: '   ' }],
    ['too long', { reason: 'x'.repeat(501) }],
  ])('refuses a %s reason and changes nothing', async (_name, body) => {
    const { orderId } = await confirmedOrder(1);

    await cancel(orderId, body).expect(400);

    expect((await orderRow(orderId)).status).toBe('CONFIRMED');
    expect(await stockAt(await komId())).toEqual({ onHand: 1, reserved: 1 });
  });

  it('refuses an order that has an invoice draft', async () => {
    const { orderId } = await confirmedOrder(1);
    await http('post', `/sales-orders/${orderId}/create-invoice`).expect(201);

    const res = await cancel(orderId).expect(400);

    expect(res.body.code).toBe('SALES_ORDER_HAS_INVOICE');
    expect((await orderRow(orderId)).status).toBe('CONFIRMED');
  });

  it('never ends up cancelled and invoiced when both are requested at once', async () => {
    for (let round = 0; round < 5; round += 1) {
      const { orderId } = await confirmedOrder();

      const [cancelled, invoiced] = await Promise.all([
        cancel(orderId),
        http('post', `/sales-orders/${orderId}/create-invoice`),
      ]);

      const invoices = await tenantPrisma().invoice.count({
        where: { sales_order_id: orderId },
      });
      const status = (await orderRow(orderId)).status;
      expect([cancelled.status === 200, invoiced.status === 201]).toEqual(
        status === 'CANCELLED' ? [true, false] : [false, true],
      );
      expect(invoices).toBe(status === 'CANCELLED' ? 0 : 1);
    }
  });

  it.each<{ role: TenantMemberRole; status: number }>([
    { role: 'TECH', status: 403 },
    { role: 'ACCOUNTING', status: 403 },
    { role: 'SALES', status: 200 },
    { role: 'ADMIN', status: 200 },
    { role: 'OWNER', status: 200 },
  ])('answers $status for role $role', async ({ role, status }) => {
    const { orderId } = await confirmedOrder();
    const bearer = await createRoleBearer(app, prisma, tenant, siteId, role);

    await cancel(orderId, { reason: 'Abgesagt' }, bearer).expect(status);

    expect((await orderRow(orderId)).status).toBe(
      status === 200 ? 'CANCELLED' : 'CONFIRMED',
    );
  });

  it('does not cancel an order of a site the member is not authorized for', async () => {
    const { orderId } = await confirmedOrder(1);
    const legalEntity = await tenantPrisma().legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });
    const otherSite = await tenantPrisma().site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: legalEntity.id,
        code: 'SITE-B',
        name: 'Site B',
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });
    await tenantPrisma().salesOrder.update({
      where: { id: orderId },
      data: { site_id: otherSite.id },
    });

    await cancel(orderId).expect(404);

    expect((await orderRow(orderId)).status).toBe('CONFIRMED');
    expect(await stockAt(await komId())).toEqual({ onHand: 1, reserved: 1 });
  });

  it('does not let another tenant cancel the order', async () => {
    const { orderId } = await confirmedOrder(1);

    await cancel(orderId, { reason: 'Fremd' }, otherToken).expect(404);

    expect((await orderRow(orderId)).status).toBe('CONFIRMED');
    expect(await stockAt(await komId())).toEqual({ onHand: 1, reserved: 1 });
  });
});
