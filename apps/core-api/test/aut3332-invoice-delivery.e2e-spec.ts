/** AUT-3332: e-mail delivery, "handed over" and the history of an issued invoice. */
import { INestApplication } from '@nestjs/common';
import { jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { EmailProviderError } from '../src/notifications/email/email-provider.js';
import { FakeEmailProvider } from '../src/notifications/email/fake-email-provider.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { buildInvoiceListWhere } from '../src/sales/invoice-list-cursor.js';
import { bootstrapE2eApp } from './helpers/e2e-suite.js';
import { seedLegacyInvoicePdf } from './invoice-branding-archive-test-utils.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';

const ENV_NAMES = [
  'NOTIFICATION_EMAIL_MODE',
  'NOTIFICATION_EMAIL_FROM_ADDRESS',
] as const;
const env = ENV_NAMES.map((name) => [name, process.env[name]] as const);

describe('Invoice delivery (AUT-3332 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: TestTenantResult;
  let other: TestTenantResult;
  let prisma: PrismaService;
  let mail: FakeEmailProvider;
  let owner: string;
  let mechanic: string;
  let customerId: string;
  let siteId: string;

  beforeAll(async () => {
    process.env.NOTIFICATION_EMAIL_MODE = 'fake';
    process.env.NOTIFICATION_EMAIL_FROM_ADDRESS = 'belege@example.com';
    ({ app, basePrisma } = await bootstrapE2eApp());
    mail = app.get(FakeEmailProvider);
    const auth = app.get(AuthService);
    tenant = await createTestTenant(basePrisma, 'inv-delivery');
    other = await createTestTenant(basePrisma, 'inv-delivery-other');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    await seedReadySellerAndAccountingProfile(basePrisma, tenant.tenantId);
    customerId = (await seedInvoiceReadyCustomer(basePrisma, tenant.tenantId))
      .id;
    siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
    await basePrisma.user.update({
      where: { email: tenant.email },
      data: { firstName: 'Sam', lastName: 'Berger' },
    });
    owner = `Bearer ${createTestAuthToken(auth, tenant, { auth_time: 1_700_000_000 })}`;
    mechanic = await createMemberBearer(basePrisma, auth, tenant, 'TECH');
  }, 120_000);

  beforeEach(async () => {
    mail.reset();
    process.env.NOTIFICATION_EMAIL_MODE = 'fake';
    await prisma.invoiceDelivery.deleteMany();
    await prisma.invoice.deleteMany();
    await prisma.customer.updateMany({ data: { email: 'max@example.com' } });
  });

  afterAll(async () => {
    for (const [name, value] of env) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    for (const row of [tenant, other]) {
      await cleanupTestTenantGraph(
        createTenantAwarePrisma(basePrisma, row.tenantId),
        row.tenantId,
      );
    }
    await teardownTestApp(app, basePrisma);
  });

  async function createInvoice(status: 'ISSUED' | 'DRAFT' = 'ISSUED') {
    const key = `invoices/aut3332-${randomUUID()}.pdf`;
    const number = `RE-${randomUUID().slice(0, 8)}`;
    const invoice = await prisma.invoice.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        customer_id: customerId,
        status,
        invoice_number: status === 'DRAFT' ? null : number,
        due_date: new Date(),
        total_net: 100,
        total_tax: 20,
        total_gross: 120,
        pdf_storage_bucket: 'test-invoice-pdf',
        pdf_storage_key: key,
        pdf_generated_at: new Date(),
      },
      select: { id: true },
    });
    seedLegacyInvoicePdf(
      app,
      'test-invoice-pdf',
      key,
      Buffer.from('%PDF-1.4 e2e'),
    );
    return { id: invoice.id, number };
  }

  const deliveries = (id: string) => `/api/invoices/${id}/deliveries`;
  const history = (id: string, bearer = owner) =>
    request(app.getHttpServer())
      .get(deliveries(id))
      .set('Authorization', bearer);
  const deliver = (
    id: string,
    body: Record<string, unknown> = { channel: 'EMAIL' },
    key: string = randomUUID(),
    bearer = owner,
  ) =>
    request(app.getHttpServer())
      .post(deliveries(id))
      .set('Authorization', bearer)
      .set('Idempotency-Key', key)
      .send(body);

  it('WHEN an issued invoice is sent THEN the customer gets the PDF and the history names date, address and sender', async () => {
    const invoice = await createInvoice();

    await deliver(invoice.id, {
      channel: 'EMAIL',
      message: 'Danke für den Besuch.',
    }).expect(201);

    expect(mail.sent).toHaveLength(1);
    const [{ message }] = mail.sent;
    expect(message.to).toBe('max@example.com');
    expect(message.text).toBe('Danke für den Besuch.');
    expect(message.subject).toContain(invoice.number);
    expect(message.attachments?.[0]).toMatchObject({
      filename: `${invoice.number}.pdf`,
      contentType: 'application/pdf',
    });
    expect(message.attachments?.[0].content.toString()).toBe('%PDF-1.4 e2e');
    const { body } = await history(invoice.id).expect(200);
    expect(body.deliveries).toHaveLength(1);
    expect(body.deliveries[0]).toMatchObject({
      channel: 'EMAIL',
      state: 'SENT',
      recipientEmail: 'max@example.com',
    });
    expect(body.deliveries[0].createdByName).toBe('Sam Berger');
    const age = Date.now() - Date.parse(body.deliveries[0].createdAt);
    expect(Math.abs(age)).toBeLessThan(60_000);
    expect(body.draft).toMatchObject({
      recipientEmail: 'max@example.com',
      attachmentName: `${invoice.number}.pdf`,
      eInvoice: false,
    });
  });

  it('WHEN the same request arrives twice THEN one e-mail leaves, and a new request sends again', async () => {
    const invoice = await createInvoice();
    const key = randomUUID();

    const first = await deliver(invoice.id, { channel: 'EMAIL' }, key).expect(
      201,
    );
    const repeat = await deliver(invoice.id, { channel: 'EMAIL' }, key).expect(
      201,
    );

    expect(repeat.body.id).toBe(first.body.id);
    expect(mail.sent).toHaveLength(1);
    await deliver(invoice.id).expect(201);
    expect(mail.sent).toHaveLength(2);
    expect((await history(invoice.id)).body.deliveries).toHaveLength(2);
  });

  it('WHEN a second send arrives while the first is running THEN it is refused and one e-mail leaves', async () => {
    const invoice = await createInvoice();
    const original = mail.send.bind(mail);
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const sending = new Promise<void>((resolve) => (started = resolve));
    jest.spyOn(mail, 'send').mockImplementationOnce(async (...args) => {
      started();
      await gate;
      return original(...args);
    });

    const first = deliver(invoice.id).then((response) => response);
    await sending;
    const second = await deliver(invoice.id);
    release();

    expect(second.status).toBe(409);
    expect(second.body.code).toBe('INVOICE_DELIVERY_IN_PROGRESS');
    expect((await first).status).toBe(201);
    expect(mail.sent).toHaveLength(1);
  });

  it('WHEN the customer has no e-mail THEN a typed address sends, and "handed over" records without an e-mail', async () => {
    await prisma.customer.updateMany({ data: { email: null } });
    const invoice = await createInvoice();

    expect((await history(invoice.id)).body.draft.recipientEmail).toBeNull();
    const refused = await deliver(invoice.id).expect(400);
    expect(refused.body.code).toBe('INVOICE_DELIVERY_RECIPIENT_INVALID');
    await deliver(invoice.id, {
      channel: 'EMAIL',
      recipientEmail: 'neu@example.com',
    }).expect(201);
    await deliver(invoice.id, { channel: 'HANDED_OVER' }).expect(201);

    expect(mail.sent.map((row) => row.message.to)).toEqual(['neu@example.com']);
    const { body } = await history(invoice.id);
    expect(
      body.deliveries.map((row: { channel: string }) => row.channel),
    ).toEqual(['HANDED_OVER', 'EMAIL']);
  });

  it('WHEN the provider refuses THEN nothing is recorded and the same request can be repeated', async () => {
    const invoice = await createInvoice();
    const key = randomUUID();
    jest
      .spyOn(mail, 'send')
      .mockRejectedValueOnce(
        new EmailProviderError('permanent', 'HTTP_400', 'no'),
      );

    const refused = await deliver(invoice.id, { channel: 'EMAIL' }, key).expect(
      422,
    );

    expect(refused.body.code).toBe('INVOICE_DELIVERY_NOT_DELIVERED');
    expect((await history(invoice.id)).body.deliveries).toEqual([]);
    await deliver(invoice.id, { channel: 'EMAIL' }, key).expect(201);
  });

  it('WHEN the provider does not answer THEN the history says unconfirmed and the same request sends nothing', async () => {
    const invoice = await createInvoice();
    const key = randomUUID();
    const send = jest.spyOn(mail, 'send');
    send.mockClear();
    send.mockRejectedValueOnce(
      new EmailProviderError('transient', 'TIMEOUT', 'late'),
    );

    await deliver(invoice.id, { channel: 'EMAIL' }, key).expect(409);
    const repeat = await deliver(invoice.id, { channel: 'EMAIL' }, key).expect(
      409,
    );

    expect(repeat.body.code).toBe('INVOICE_DELIVERY_UNCONFIRMED');
    expect(send).toHaveBeenCalledTimes(1);
    expect((await history(invoice.id)).body.deliveries[0].state).toBe(
      'UNCONFIRMED',
    );
  });

  it('WHEN e-mail delivery is off THEN 422 and nothing is recorded', async () => {
    process.env.NOTIFICATION_EMAIL_MODE = 'off';
    const invoice = await createInvoice();

    const refused = await deliver(invoice.id).expect(422);

    expect(refused.body.code).toBe('INVOICE_DELIVERY_NOT_DELIVERED');
    expect((await history(invoice.id)).body.deliveries).toEqual([]);
  });

  it('WHEN the invoice is a draft THEN it cannot be sent or handed over', async () => {
    const invoice = await createInvoice('DRAFT');

    for (const channel of ['EMAIL', 'HANDED_OVER']) {
      const refused = await deliver(invoice.id, { channel }).expect(409);
      expect(refused.body.code).toBe('INVOICE_DELIVERY_NOT_ISSUED');
    }
    expect((await history(invoice.id)).body.draft).toBeNull();
  });

  it('WHEN a mechanic calls THEN 403 for history and send', async () => {
    const invoice = await createInvoice();

    await history(invoice.id, mechanic).expect(403);
    await deliver(
      invoice.id,
      { channel: 'EMAIL' },
      randomUUID(),
      mechanic,
    ).expect(403);
    expect(mail.sent).toHaveLength(0);
  });

  it('WHEN another tenant calls THEN 404 and nothing is sent', async () => {
    const invoice = await createInvoice();
    const stranger = `Bearer ${createTestAuthToken(app.get(AuthService), other)}`;

    await history(invoice.id, stranger).expect(404);
    await deliver(
      invoice.id,
      { channel: 'EMAIL' },
      randomUUID(),
      stranger,
    ).expect(404);
    expect(mail.sent).toHaveLength(0);
  });

  it('WHEN the list filters UNSENT THEN only issued invoices without a delivery remain', async () => {
    const sent = await createInvoice();
    const open = await createInvoice();
    await createInvoice('DRAFT');
    await deliver(sent.id, { channel: 'HANDED_OVER' }).expect(201);
    const handshake = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set('Authorization', owner)
      .expect(200);

    const { body } = await request(app.getHttpServer())
      .get('/api/sales/invoices')
      .query({ pagination: 'cursor', status: 'UNSENT' })
      .set('Authorization', owner)
      .set(SCOPE_CONTEXT_HEADER, handshake.body.scopeContext as string)
      .expect(200);

    expect(body.data.map((row: { id: string }) => row.id)).toEqual([open.id]);
  });

  it('WHEN the invoice is an e-invoice THEN plain e-mail is refused and a sent e-invoice counts as sent', async () => {
    const invoice = await createInvoice();
    const legalEntity = await prisma.legalEntity.findFirstOrThrow({
      select: { id: true },
    });
    const document = await prisma.eInvoiceDocument.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        legal_entity_id: legalEntity.id,
        invoice_id: invoice.id,
        profile_code: 'ZUGFERD_EN16931',
        profile_version: '2.3',
        snapshot_sha256: '0'.repeat(64),
        xml_sha256: '0'.repeat(64),
      },
    });

    expect((await history(invoice.id)).body.draft.eInvoice).toBe(true);
    const refused = await deliver(invoice.id).expect(409);
    expect(refused.body.code).toBe('INVOICE_DELIVERY_E_INVOICE');
    expect(mail.sent).toHaveLength(0);

    await prisma.eInvoiceDispatch.create({
      data: {
        tenant_id: tenant.tenantId,
        document_id: document.id,
        operation: 'EMAIL',
        request_key: randomUUID(),
        state: 'SENT',
      },
    });
    const unsent = await prisma.invoice.findMany({
      where: buildInvoiceListWhere(tenant.tenantId, { status: 'UNSENT' }),
      select: { id: true },
    });
    expect(unsent).toEqual([]);
    await prisma.eInvoiceDispatch.deleteMany();
    await prisma.eInvoiceDocument.deleteMany();
  });
});
