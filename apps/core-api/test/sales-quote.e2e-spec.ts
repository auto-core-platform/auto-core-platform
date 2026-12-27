import { jest } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TenantMemberRole } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { siteDay } from '../src/common/i18n/vienna-date-time.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { EmailProviderResolver } from '../src/notifications/email/email-provider.resolver.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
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

const DAY = 24 * 60 * 60 * 1000;
const day = (offset: number) => siteDay(new Date(Date.now() + offset * DAY));

describe('Parts quote as a sales order status (AUT-3370, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: LedgerService;
  let tenant: TestTenantResult;
  let otherTenant: TestTenantResult;
  let token: string;
  let otherToken: string;
  let siteId: string;
  let binR12: string;
  let itemId = '';
  let customerId: string;
  const savedEnv = { ...process.env };
  const deliver = jest.fn<() => Promise<{ providerMessageId: string }>>();

  const tenantPrisma = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const inSession = <T>(fn: () => T) => runInTestSession(tenant, siteId, fn);
  const http = (
    method: 'post' | 'patch' | 'get' | 'delete',
    path: string,
    bearer = token,
  ) =>
    request(app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', `Bearer ${bearer}`);

  const { stockAt } = salesPickFixtures({
    tenantPrisma,
    siteId: () => siteId,
    itemId: () => itemId,
    customerId: () => customerId,
    post: (path) => http('post', path),
  });

  const createQuote = async (validUntil = day(14)) => {
    const res = await http('post', '/sales-orders')
      .send({
        customer_id: customerId,
        quote_valid_until: validUntil,
        items: [
          {
            catalog_item_id: itemId,
            description: 'Bremsscheibe',
            quantity: 4,
            unit_price: 50,
            tax_rate: 20,
            line_discount_type: 'PERCENTAGE',
            line_discount_value: 10,
          },
        ],
      })
      .expect(201);
    return res.body as { id: string; items: { id: string }[] };
  };

  /** A quote whose validity passed; the API refuses to create one. */
  const createExpiredQuote = async () => {
    const quote = await createQuote();
    await tenantPrisma().salesOrder.update({
      where: { id: quote.id },
      data: { quote_valid_until: new Date(day(-1)) },
    });
    return quote;
  };

  const orderRow = (orderId: string) =>
    tenantPrisma().salesOrder.findFirstOrThrow({
      where: { id: orderId },
      include: { items: true },
    });

  beforeAll(async () => {
    process.env.NOTIFICATION_EMAIL_MODE = 'fake';
    process.env.NOTIFICATION_EMAIL_FROM_ADDRESS = 'noreply@acp.example';
    app = await createE2eApp();
    jest
      .spyOn(app.get(EmailProviderResolver), 'resolve')
      .mockReturnValue({ send: deliver } as never);
    prisma = app.get(PrismaService);
    ledger = app.get(LedgerService);
    tenant = await createTestTenant(prisma, 'aut3370');
    otherTenant = await createTestTenant(prisma, 'aut3370-other');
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
    await tenantPrisma().customer.update({
      where: { id: customerId },
      data: { email: 'kunde@example.com' },
    });
  });

  afterAll(async () => {
    await teardownTestSuite(app, prisma, otherTenant);
    await teardownTestSuite(app, prisma, tenant);
    process.env = savedEnv;
  });

  beforeEach(async () => {
    deliver.mockReset();
    deliver.mockResolvedValue({ providerMessageId: 'm1' });
    itemId = await createStockedPart({
      tenantPrisma: tenantPrisma(),
      tenantId: tenant.tenantId,
      ledger,
      inSession,
      binId: binR12,
      skuPrefix: 'AUT3370',
    });
  });

  it('WHEN a quote is created THEN it has its validity, reserves no stock and takes no order step', async () => {
    const quote = await createQuote();

    expect(await orderRow(quote.id)).toMatchObject({
      status: 'QUOTE',
      quote_valid_until: new Date(day(14)),
    });
    expect(await stockAt(binR12)).toEqual({ onHand: 5, reserved: 0 });
    await http('patch', `/sales-orders/${quote.id}`)
      .send({ status: 'CONFIRMED' })
      .expect(400);
    for (const [path, body] of [
      ['create-invoice', {}],
      ['cancel', { reason: 'x' }],
    ] as const) {
      const res = await http('post', `/sales-orders/${quote.id}/${path}`)
        .send(body)
        .expect(409);
      expect(res.body.code).toBe('SALES_QUOTE_NOT_ORDER');
    }
    expect(await stockAt(binR12)).toEqual({ onHand: 5, reserved: 0 });
  });

  it('WHEN an open quote is discarded THEN it is deleted, a rejected one stays', async () => {
    const open = await createQuote();
    await http('delete', `/sales-orders/${open.id}`).expect(200);
    await http('get', `/sales-orders/${open.id}`).expect(404);

    const rejected = await createQuote();
    await http('post', `/sales-orders/${rejected.id}/quote/reject`).expect(200);
    await http('delete', `/sales-orders/${rejected.id}`).expect(400);
  });

  it('WHEN the validity lies in the past THEN no quote is created', async () => {
    const res = await http('post', '/sales-orders')
      .send({ customer_id: customerId, quote_valid_until: day(-1), items: [] })
      .expect(400);
    expect(res.body.code).toBe('SALES_QUOTE_VALIDITY_PAST');
  });

  it('WHEN the validity of an open quote is moved THEN only quotes take it', async () => {
    const quote = await createExpiredQuote();
    const move = (quote_valid_until: string) =>
      http('patch', `/sales-orders/${quote.id}`).send({ quote_valid_until });

    await move(day(30)).expect(200);
    expect((await orderRow(quote.id)).quote_valid_until).toEqual(
      new Date(day(30)),
    );
    await http('post', `/sales-orders/${quote.id}/quote/convert`)
      .send({})
      .expect(200);
    const late = await move(day(31)).expect(409);
    expect(late.body.code).toBe('SALES_QUOTE_NOT_OPEN');
  });

  it('WHEN the quote is printed and mailed THEN the customer gets the PDF', async () => {
    const quote = await createQuote();

    const pdf = await http('get', `/sales-orders/${quote.id}/quote/pdf`)
      .buffer(true)
      .expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');

    const sent = await http('post', `/sales-orders/${quote.id}/quote/send`)
      .send({ language: 'de' })
      .expect(200);
    expect(sent.body).toEqual({ recipient: 'kunde@example.com' });
    expect(deliver).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'kunde@example.com',
        attachments: [
          expect.objectContaining({ contentType: 'application/pdf' }),
        ],
      }),
      expect.anything(),
    );
    expect((await orderRow(quote.id)).status).toBe('QUOTE');
  });

  it('WHEN the provider fails or the address is bad THEN the send is refused', async () => {
    const quote = await createQuote();
    const send = (body: object) =>
      http('post', `/sales-orders/${quote.id}/quote/send`).send(body);

    const bad = await send({ recipientEmail: 'nope' }).expect(400);
    expect(bad.body.code).toBe('SALES_QUOTE_RECIPIENT_INVALID');
    deliver.mockRejectedValue(new Error('down'));
    const failed = await send({}).expect(422);
    expect(failed.body.code).toBe('SALES_QUOTE_EMAIL_NOT_DELIVERED');
  });

  it('WHEN a quote is converted THEN lines, prices and discount are kept and it works only once', async () => {
    const quote = await createQuote();
    const before = await orderRow(quote.id);

    const results = await Promise.all([
      http('post', `/sales-orders/${quote.id}/quote/convert`).send({}),
      http('post', `/sales-orders/${quote.id}/quote/convert`).send({}),
    ]);

    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    const after = await orderRow(quote.id);
    expect(after.status).toBe('DRAFT');
    expect(after.total_amount).toEqual(before.total_amount);
    expect(after.items).toEqual(before.items);
    const again = await http(
      'post',
      `/sales-orders/${quote.id}/quote/convert`,
    ).expect(409);
    expect(again.body.code).toBe('SALES_QUOTE_NOT_OPEN');
    const invoice = await http(
      'post',
      `/sales-orders/${quote.id}/create-invoice`,
    ).expect(201);
    expect(invoice.body.sales_order_id).toBe(quote.id);
  });

  it('WHEN an expired quote is converted THEN it asks first and converts on acceptance', async () => {
    const quote = await createExpiredQuote();
    const convert = (body: object) =>
      http('post', `/sales-orders/${quote.id}/quote/convert`).send(body);

    const warned = await convert({}).expect(409);
    expect(warned.body.code).toBe('SALES_QUOTE_EXPIRED');
    expect((await orderRow(quote.id)).status).toBe('QUOTE');
    await http('post', `/sales-orders/${quote.id}/quote/send`)
      .send({})
      .expect(409);
    await convert({ acceptExpired: true }).expect(200);
    expect((await orderRow(quote.id)).status).toBe('DRAFT');
  });

  it('WHEN a quote is rejected THEN it is locked and only found as rejected', async () => {
    const quote = await createQuote();
    await http('post', `/sales-orders/${quote.id}/quote/reject`).expect(200);

    await http('post', `/sales-orders/${quote.id}/quote/convert`)
      .send({})
      .expect(409);
    await http('patch', `/sales-orders/${quote.id}`)
      .send({ items: [] })
      .expect(409);
  });

  it('WHEN the list is filtered THEN valid, expired and rejected quotes are told apart', async () => {
    const valid = await createQuote();
    const expired = await createExpiredQuote();
    const rejected = await createQuote();
    await http('post', `/sales-orders/${rejected.id}/quote/reject`).expect(200);
    const ids = async (status: string) =>
      (
        await http('get', `/sales-orders?status=${status}&pageSize=100`).expect(
          200,
        )
      ).body.data.map((order: { id: string }) => order.id) as string[];
    const mine = [valid.id, expired.id, rejected.id];
    const found = async (status: string) =>
      (await ids(status)).filter((id) => mine.includes(id));

    expect(await found('QUOTE,DRAFT,CONFIRMED,IN_PROGRESS,COMPLETED')).toEqual([
      valid.id,
    ]);
    expect(await found('QUOTE')).toEqual([valid.id]);
    expect(await found('QUOTE_EXPIRED')).toEqual([expired.id]);
    expect(await found('QUOTE_REJECTED')).toEqual([rejected.id]);
  });

  it.each<{ role: TenantMemberRole; change: number; read: number }>([
    { role: 'TECH', change: 403, read: 403 },
    { role: 'ACCOUNTING', change: 403, read: 200 },
    { role: 'SALES', change: 200, read: 200 },
  ])(
    'WHEN $role works on a quote THEN reading answers $read and changing $change',
    async ({ role, change, read }) => {
      const quote = await createQuote();
      const bearer = await createRoleBearer(app, prisma, tenant, siteId, role);
      const base = `/sales-orders/${quote.id}/quote`;

      await http('get', `${base}/pdf`, bearer).expect(read);
      await http('post', `${base}/send`, bearer).send({}).expect(change);
      await http('post', `${base}/convert`, bearer).send({}).expect(change);
      await http('post', `${base}/reject`, bearer).expect(
        change === 200 ? 409 : change,
      );
    },
  );

  it.each([
    [TenantMemberRole.TECH, 403],
    [TenantMemberRole.ACCOUNTING, 200],
  ])(
    'WHEN the role %s uses the quote routes THEN it may not change the quote',
    async (role, pdfStatus) => {
      const quote = await createQuote();
      const bearer = await createRoleBearer(app, prisma, tenant, siteId, role);
      const base = `/sales-orders/${quote.id}/quote`;

      await http('get', `${base}/pdf`, bearer).expect(pdfStatus);
      await http('post', `${base}/send`, bearer).send({}).expect(403);
      await http('post', `${base}/convert`, bearer).send({}).expect(403);
      await http('post', `${base}/reject`, bearer).expect(403);
      expect((await orderRow(quote.id)).status).toBe('QUOTE');
    },
  );

  it('WHEN another tenant asks for the quote THEN it is not found', async () => {
    const quote = await createQuote();
    const base = `/sales-orders/${quote.id}/quote`;

    await http('get', `${base}/pdf`, otherToken).expect(404);
    await http('post', `${base}/send`, otherToken).send({}).expect(404);
    await http('post', `${base}/convert`, otherToken).send({}).expect(404);
    await http('post', `${base}/reject`, otherToken).expect(404);
    expect((await orderRow(quote.id)).status).toBe('QUOTE');
  });
});
