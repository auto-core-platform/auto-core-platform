import { INestApplication, Logger } from '@nestjs/common';
import { InvoiceStatus, RksvMode } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { createEnvFiskalyCredentialResolver } from '../src/common/fiskaly/fiskaly-credentials.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createRecordedFiskalyFetch } from '../src/settlement/fiskaly-recorded-fetch.test-fixtures.js';
import { FiskalySignAtHttpAdapter } from '../src/settlement/fiskaly-sign-at-http.adapter.js';
import { FISKALY_SIGN_AT_PROVIDER } from '../src/settlement/fiskaly-sign-at.types.js';
import { SETTLEMENT_ERROR_CODES } from '../src/settlement/settlement.constants.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { createWorkshopInvoiceViaApi } from './helpers/workshop-invoice-factory.js';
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
import { teardownTestApp } from './test-lifecycle.js';

const SECRET_REF = 'fiskaly/aut4497';
const API_SECRET = 'synthetic-api-secret-aut4497';

describe('Settlement through the real fiskaly SIGN AT adapter (e2e, recorded answers)', () => {
  const originalFlag = process.env.FISKALY_SIGN_AT_LIVE_ENABLED;
  const recorded = createRecordedFiskalyFetch();
  const env: NodeJS.ProcessEnv = {};
  let app: INestApplication;
  let tenantPrisma: PrismaService;
  let tenant: TestTenantResult;
  let authToken: string;
  let registerId: string;
  let customerId: string;
  let vehicleId: string;
  let logged: jest.SpyInstance[];

  beforeAll(async () => {
    process.env.FISKALY_SIGN_AT_LIVE_ENABLED = 'true';
    app = await createE2eApp(
      (builder) =>
        builder
          .overrideProvider(FISKALY_SIGN_AT_PROVIDER)
          .useValue(
            new FiskalySignAtHttpAdapter(
              createEnvFiskalyCredentialResolver(env),
              recorded.fetchImpl,
            ),
          ),
      { productionErrorFilter: true },
    );
    const prisma = app.get<PrismaService>(PrismaService);
    tenant = await createTestTenant(prisma, 'aut4497');
    tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    authToken = createTestAuthToken(app.get(AuthService), tenant);
    env.FISKALY_CREDENTIALS_JSON = JSON.stringify({
      [SECRET_REF]: {
        tenantId: tenant.tenantId,
        apiKey: 'synthetic-api-key',
        apiSecret: API_SECRET,
      },
    });
    const siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    const { entity } = await seedReadySellerAndAccountingProfile(
      prisma,
      tenant.tenantId,
    );
    await tenantPrisma.legalEntity.update({
      where: { id: entity.id },
      data: { rksv_mode: RksvMode.REQUIRED_ACP_RKSV },
    });
    const register = await tenantPrisma.fiscalRegister.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        legal_entity_id: entity.id,
        provider: 'FISKALY_SIGN_AT_1_2_6',
        provider_cash_register_id: randomUUID(),
        provider_scu_id: randomUUID(),
        provider_state: 'INITIALIZED',
        env: 'TEST',
        credentials_secret_ref: SECRET_REF,
      },
    });
    registerId = register.id;
    customerId = (await seedInvoiceReadyCustomer(prisma, tenant.tenantId)).id;
    const vehicle = await tenantPrisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        vin: `WVWZZZ1KZ8W${Date.now().toString().slice(-6)}`,
      },
    });
    vehicleId = vehicle.id;
  });

  beforeEach(() => {
    recorded.calls.length = 0;
    logged = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level),
    );
  });

  afterEach(() => {
    const output = JSON.stringify(logged.flatMap((spy) => spy.mock.calls));
    logged.forEach((spy) => spy.mockRestore());
    expectNoSecret(output);
  });

  afterAll(async () => {
    if (originalFlag === undefined) {
      delete process.env.FISKALY_SIGN_AT_LIVE_ENABLED;
    } else {
      process.env.FISKALY_SIGN_AT_LIVE_ENABLED = originalFlag;
    }
    await teardownTestApp(app);
  });

  function expectNoSecret(text: string) {
    for (const secret of [
      API_SECRET,
      'synthetic-api-key',
      'synthetic-access-token',
      'synthetic-refresh-token',
    ]) {
      expect(text).not.toContain(secret);
    }
  }

  const issueInvoice = () =>
    createWorkshopInvoiceViaApi(app, authToken, { customerId, vehicleId });

  const post = (path: string, body: object) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${authToken}`)
      .send(body);

  const invoiceStatus = async (id: string) =>
    (await tenantPrisma.invoice.findFirstOrThrow({ where: { id } })).status;

  const receiptCalls = () =>
    recorded.calls.filter((call) => !call.url.endsWith('/auth'));

  it('WHEN fiskaly answers the sign call THEN the invoice is paid and the receipt is signed', async () => {
    const invoice = await issueInvoice();

    const res = await post(`/api/invoices/${invoice.id}/settlement`, {
      idempotencyKey: randomUUID(),
      method: 'CASH',
    }).expect(201);

    expect(res.body.payment.status).toBe('SETTLED');
    expect(await invoiceStatus(invoice.id)).toBe(InvoiceStatus.PAID);
    expect(receiptCalls().map((call) => call.method)).toEqual(['PUT']);
    expectNoSecret(JSON.stringify(res.body));
  });

  it('WHEN the answer is lost THEN reconcile retrieves the same receipt and signs nothing twice', async () => {
    const invoice = await issueInvoice();
    const idempotencyKey = randomUUID();
    recorded.state.loseAnswer = true;

    const lost = await post(`/api/invoices/${invoice.id}/settlement`, {
      idempotencyKey,
      method: 'CASH',
    }).expect(201);
    expect(lost.body.payment.status).toBe('UNKNOWN');
    expect(await invoiceStatus(invoice.id)).toBe(InvoiceStatus.ISSUED);

    const res = await post(`/api/invoices/${invoice.id}/settlement/reconcile`, {
      idempotencyKey,
    }).expect(201);

    expect(res.body.payment.status).toBe('SETTLED');
    expect(await invoiceStatus(invoice.id)).toBe(InvoiceStatus.PAID);
    const calls = receiptCalls();
    expect(calls.map((call) => call.method)).toEqual(['PUT', 'GET']);
    expect(calls[1].url).toBe(calls[0].url);
    expectNoSecret(JSON.stringify([lost.body, res.body]));
  });

  it('WHEN a live register gets a test answer THEN neither sign nor reconcile settles the invoice', async () => {
    await tenantPrisma.fiscalRegister.updateMany({
      where: { id: registerId },
      data: { env: 'LIVE' },
    });
    const invoice = await issueInvoice();
    const idempotencyKey = randomUUID();

    const sign = await post(`/api/invoices/${invoice.id}/settlement`, {
      idempotencyKey,
      method: 'CASH',
    }).expect(422);
    const reconcile = await post(
      `/api/invoices/${invoice.id}/settlement/reconcile`,
      { idempotencyKey },
    ).expect(422);

    for (const res of [sign, reconcile]) {
      expect(res.body.code).toBe(
        SETTLEMENT_ERROR_CODES.FISCAL_RECEIPT_ENV_MISMATCH,
      );
    }
    expect(await invoiceStatus(invoice.id)).toBe(InvoiceStatus.ISSUED);
    const payment = await tenantPrisma.payment.findFirstOrThrow({
      where: { invoice_id: invoice.id },
      include: { fiscal_receipts: true },
    });
    expect(payment.status).toBe('PENDING');
    expect(payment.fiscal_receipts.map((r) => r.state)).toEqual(['PENDING']);
    await tenantPrisma.fiscalRegister.updateMany({
      where: { id: registerId },
      data: { env: 'TEST' },
    });
  });

  it('WHEN the register has no resolvable secret THEN nothing is sent and no payment or Storno is stored', async () => {
    const paid = await issueInvoice();
    const settled = await post(`/api/invoices/${paid.id}/settlement`, {
      idempotencyKey: randomUUID(),
      method: 'CASH',
    }).expect(201);
    await tenantPrisma.fiscalRegister.updateMany({
      where: { id: registerId },
      data: { credentials_secret_ref: 'fiskaly/unknown' },
    });
    const invoice = await issueInvoice();
    recorded.calls.length = 0;

    const storno = await post(
      `/api/fiscal-receipts/${settled.body.payment.fiscalReceipts[0].id}/cancellation`,
      { idempotencyKey: randomUUID() },
    ).expect(422);
    expect(storno.body.code).toBe(SETTLEMENT_ERROR_CODES.ACP_RKSV_UNAVAILABLE);

    const res = await post(`/api/invoices/${invoice.id}/settlement`, {
      idempotencyKey: randomUUID(),
      method: 'CASH',
    }).expect(422);

    expect(res.body.code).toBe(SETTLEMENT_ERROR_CODES.ACP_RKSV_UNAVAILABLE);
    expect(recorded.calls).toEqual([]);
    expect(
      await tenantPrisma.payment.count({ where: { invoice_id: invoice.id } }),
    ).toBe(0);
    expect(
      await tenantPrisma.fiscalReceipt.count({
        where: { payment: { invoice_id: paid.id } },
      }),
    ).toBe(1);
  });
});
