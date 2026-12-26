import { randomBytes, randomUUID } from 'node:crypto';
import { INestApplication, Logger } from '@nestjs/common';
import { RksvMode } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { createFakeFiskalyAt } from '../src/cash-register/austria/fiskaly-at-fake.test-fixtures.js';
import { AUSTRIAN_SETUP_PROVIDER } from '../src/cash-register/austria/austrian-setup.types.js';
import { FiskalyAtSetupAdapter } from '../src/cash-register/austria/fiskaly-at-setup.adapter.js';
import { enableLegacyMigrationPurgeFlag } from '../src/prisma/fixtures/legacy-migration-purge-flag.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { assertRegisterTakesPayments } from '../src/settlement/settlement-register-gate.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { createWorkshopInvoiceViaApi } from './helpers/workshop-invoice-factory.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const FON_USER = {
  participantId: 'TEILNEHM4498',
  userId: 'kassenuser98',
  pin: 'geheim-PIN-4498',
};

describe('Austrian register setup (AUT-4498, e2e, fake provider)', () => {
  const original = {
    live: process.env.FISKALY_SIGN_AT_LIVE_ENABLED,
    kek: process.env.SECRET_ENCRYPTION_KEY,
  };
  let app: INestApplication;
  let prisma: PrismaService;
  let fake: ReturnType<typeof createFakeFiskalyAt>;
  let tenant: TestTenantResult;
  let siteId: string;
  let entityId: string;
  let logged: jest.SpyInstance[];
  let answers: string[];

  beforeAll(async () => {
    process.env.FISKALY_SIGN_AT_LIVE_ENABLED = 'true';
    process.env.SECRET_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    const fetchImpl = ((input: string, init: RequestInit) =>
      fake.fetchImpl(input, init)) as typeof fetch;
    app = await createE2eApp(
      (builder) =>
        builder.overrideProvider(AUSTRIAN_SETUP_PROVIDER).useFactory({
          factory: () =>
            new FiskalyAtSetupAdapter(fetchImpl, createFakeFiskalyAt().env),
        }),
      { productionErrorFilter: true },
    );
    prisma = app.get<PrismaService>(PrismaService);
  });

  beforeEach(async () => {
    fake = createFakeFiskalyAt();
    answers = [];
    logged = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level),
    );
    tenant = await createTestTenant(prisma, 'aut4498');
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    const { entity } = await seedReadySellerAndAccountingProfile(
      prisma,
      tenant.tenantId,
    );
    entityId = entity.id;
    await db().legalEntity.update({
      where: { id: entityId },
      data: { rksv_mode: RksvMode.REQUIRED_ACP_RKSV },
    });
  });

  afterEach(async () => {
    const output = JSON.stringify(logged.flatMap((spy) => spy.mock.calls));
    logged.forEach((spy) => spy.mockRestore());
    expectNoAccessData(output + answers.join(''));
    await purgeRegisterTables();
    await cleanupTestTenantGraph(prisma, tenant.tenantId).catch(
      () => undefined,
    );
  });

  afterAll(async () => {
    restore('FISKALY_SIGN_AT_LIVE_ENABLED', original.live);
    restore('SECRET_ENCRYPTION_KEY', original.kek);
    await teardownTestApp(app, prisma);
  });

  function restore(key: string, value: string | undefined) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }

  const db = () => createTenantAwarePrisma(prisma, tenant.tenantId);

  async function purgeRegisterTables() {
    await runWithTenantContext(tenant.tenantId, () =>
      prisma.$transaction(async (tx) => {
        await enableLegacyMigrationPurgeFlag(tx);
        const where = { tenant_id: tenant.tenantId };
        await tx.registerExport.deleteMany({ where });
        await tx.registerReceipt.deleteMany({ where });
        await tx.cashMovementLine.deleteMany({ where });
        await tx.cashMovementTender.deleteMany({ where });
        await tx.cashMovement.deleteMany({ where });
        await tx.cashRegister.deleteMany({ where });
        await tx.fiscalProviderAccount.deleteMany({ where });
      }),
    );
  }

  function expectNoAccessData(text: string) {
    for (const secret of [
      FON_USER.participantId,
      FON_USER.userId,
      FON_USER.pin,
      'fake-key-',
      'fake-secret-',
      'fake-access-token',
      'management-secret',
    ]) {
      expect(text).not.toContain(secret);
    }
  }

  async function call(
    method: 'get' | 'post' | 'put',
    path: string,
    status: number,
    body?: object,
  ) {
    const token = createTestAuthToken(app.get(AuthService), tenant);
    const response = await request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
    answers.push(JSON.stringify(response.body));
    expect({ status: response.status, body: response.body }).toMatchObject({
      status,
    });
    return response.body;
  }

  const registersUrl = () => `/api/sites/${siteId}/cash-registers`;
  const enterUser = (status = 200) =>
    call('put', `${registersUrl()}/finanzonline`, status, FON_USER);
  const createRegister = (name = 'Werkstatt') =>
    call('post', registersUrl(), 201, { name });
  const setUp = (registerId: string, status = 200) =>
    call('post', `${registersUrl()}/${registerId}/setup`, status);
  const decommission = (registerId: string, status = 200) =>
    call('post', `${registersUrl()}/${registerId}/decommission`, status);
  const listReceipts = (registerId: string) =>
    call('get', `${registersUrl()}/${registerId}/receipts`, 200);

  async function activeRegister(name?: string) {
    await enterUser();
    const { id } = await createRegister(name);
    await setUp(id);
    return id as string;
  }

  it('WHEN the register user is entered and a register set up THEN it is active with a checked start receipt', async () => {
    await enterUser();
    const created = await createRegister();
    expect(created).toMatchObject({ country: 'AT', serialNumber: null });

    const register = await setUp(created.id);

    expect(register).toMatchObject({
      state: 'ACTIVE',
      startCheck: 'OK',
      serialNumber: 'FAKE-1',
      env: 'TEST',
    });
    const [receipt] = await listReceipts(created.id);
    expect(receipt).toMatchObject({
      type: 'INITIALIZATION',
      check: 'OK',
      registerNumber: 'FAKE-1',
      printedAt: null,
    });
    const printed = await call(
      'post',
      `${registersUrl()}/${created.id}/receipts/${receipt.id}/printed`,
      200,
    );
    expect(printed.printedAt).not.toBeNull();
    const site = await call('get', registersUrl(), 200);
    expect(site.finanzOnlineVerifiedAt).not.toBeNull();

    const account = await db().fiscalProviderAccount.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });
    expectNoAccessData(JSON.stringify(account));
    expect(fake.organizations).toHaveLength(1);
  });

  it('WHEN two registers are set up THEN they share one organization and one signature unit', async () => {
    await activeRegister('Werkstatt');
    const second = await createRegister('Verkauf');

    expect(await setUp(second.id)).toMatchObject({ state: 'ACTIVE' });

    expect(fake.organizations).toHaveLength(1);
    expect(fake.signatureUnits.size).toBe(1);
    expect(fake.registers.size).toBe(2);
  });

  it.each([
    ['creating the register', 'PUT', /\/cash-register\/[^/]+$/],
    ['initializing it', 'PATCH', /\/cash-register\/[^/]+$/],
    ['creating the signature unit', 'PUT', /\/signature-creation-unit\//],
  ])(
    'WHEN the answer to %s is lost THEN repeating the setup makes no second register',
    async (_step, method, path) => {
      await enterUser();
      const { id } = await createRegister();
      fake.state.loseAnswerTo = { method, path };

      const lost = await setUp(id, 503);
      expect(lost.code).toBe('ACP_RKSV_UNAVAILABLE');

      expect(await setUp(id)).toMatchObject({ state: 'ACTIVE' });
      expect(fake.registers.size).toBe(1);
      expect(fake.signatureUnits.size).toBe(1);
      expect(await listReceipts(id)).toHaveLength(1);
    },
  );

  it('A9: WHEN the FinanzOnline check of the start receipt fails THEN no payment is possible and the reason is shown', async () => {
    fake.state.fonCheck = 'ERROR';
    await enterUser();
    const { id } = await createRegister();

    expect(await setUp(id)).toMatchObject({
      state: 'PENDING_SETUP',
      startCheck: 'FAILED',
    });

    // A register bound by hand before does not get around the missing check.
    await bindFiscalRegister();
    const invoice = await issueInvoice();
    const settlement = await call(
      'get',
      `/api/invoices/${invoice.id}/settlement`,
      200,
    );
    expect(settlement.fiscalisationBlocker).toBe('ACP_REGISTER_NOT_READY');
    const refused = await pay(invoice.id, 422);
    expect(refused.code).toBe('CASH_REGISTER_NOT_READY');
    expect(
      await db().payment.count({ where: { invoice_id: invoice.id } }),
    ).toBe(0);

    // A later positive result makes the same register usable.
    fake.state.fonCheck = 'SUCCESS';
    expect(await setUp(id)).toMatchObject({ state: 'ACTIVE' });
    expect(fake.registers.size).toBe(1);
  });

  it('A15: WHEN a production tenant pays on a test register THEN it is refused, unless it is a test tenant', async () => {
    await activeRegister();
    await bindFiscalRegister();
    const gate = () =>
      runWithTenantContext(tenant.tenantId, () =>
        assertRegisterTakesPayments(prisma, {
          tenantId: tenant.tenantId,
          siteId,
          mode: RksvMode.REQUIRED_ACP_RKSV,
        }),
      );
    const nodeEnv = process.env.NODE_ENV;
    try {
      // Test logins do not work in production mode, so the payment's check is called directly.
      process.env.NODE_ENV = 'production';
      await expect(gate()).rejects.toMatchObject({
        response: { code: 'FISCAL_REGISTER_NOT_LIVE' },
      });

      await prisma.tenant.update({
        where: { id: tenant.tenantId },
        data: { is_test_tenant: true },
      });
      await expect(gate()).resolves.toBeUndefined();
    } finally {
      process.env.NODE_ENV = nodeEnv;
    }
  });

  it('A14: WHEN the company is German THEN the Austrian mode and the Austrian setup are refused', async () => {
    await db().legalEntity.update({
      where: { id: entityId },
      data: { country_iso: 'DE', rksv_mode: RksvMode.OFF },
    });

    const mode = await request(app.getHttpServer())
      .patch(`/api/legal-entities/${entityId}`)
      .set(
        'Authorization',
        `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`,
      )
      .send({ rksvMode: 'REQUIRED_ACP_RKSV' })
      .expect(422);
    expect(mode.body.code).toBe('FISCAL_MODE_NOT_AVAILABLE_FOR_COUNTRY');
    expect((await enterUser(422)).code).toBe('CASH_REGISTER_NOT_AVAILABLE');
    expect(fake.calls).toEqual([]);
  });

  it('WHEN the company has no address THEN nothing is sent to the provider', async () => {
    await db().legalEntity.update({
      where: { id: entityId },
      data: { address_zip: null },
    });

    expect((await enterUser(422)).code).toBe(
      'FINANZONLINE_COMPANY_DATA_MISSING',
    );
    expect(fake.calls).toEqual([]);
  });

  it('WHEN FinanzOnline refuses the user THEN the answer and the logs repeat none of it', async () => {
    fake.state.rejectFinanzOnline = true;

    const refused = await enterUser(422);

    expect(refused.code).toBe('FINANZONLINE_LOGIN_REJECTED');
    const { id } = await createRegister();
    expect((await setUp(id, 422)).code).toBe('FINANZONLINE_USER_MISSING');
    expect(fake.registers.size).toBe(0);
  });

  it('WHEN the register user has a wrong format THEN the refusal does not echo it', async () => {
    const response = await call('put', `${registersUrl()}/finanzonline`, 400, {
      ...FON_USER,
      userId: `${FON_USER.userId}!`,
    });
    expect(response.code).toBe('VALIDATION_FAILED');
    expect(fake.calls).toEqual([]);
  });

  it('WHEN receipts wait for signing THEN the register cannot be taken out of use', async () => {
    const id = await activeRegister();
    const movement = await waitingMovement(id);

    const refused = await decommission(id, 409);

    expect(refused.code).toBe('CASH_REGISTER_RECEIPTS_WAITING');
    expect([...fake.registers.values()][0].state).toBe('INITIALIZED');

    await db().cashMovement.update({
      where: { id: movement },
      data: { signing_state: 'SIGNED' },
    });
    expect(await decommission(id)).toMatchObject({ state: 'DECOMMISSIONED' });
  });

  it('WHEN a register is taken out of use THEN the final receipt and the data log are stored', async () => {
    const id = await activeRegister();
    fake.state.loseAnswerTo = { method: 'GET', path: /\/export$/ };
    await decommission(id, 503);

    const register = await decommission(id);

    expect(register).toMatchObject({ state: 'DECOMMISSIONED' });
    expect(
      (await listReceipts(id)).map((r: { type: string }) => r.type),
    ).toEqual(expect.arrayContaining(['INITIALIZATION', 'DECOMMISSION']));
    const exported = await db().registerExport.findFirstOrThrow({
      where: { register_id: id },
    });
    expect(exported.content).toContain('Belege-Gruppe');
    expect(exported.sha256).toHaveLength(64);
    expect((await setUp(id, 409)).code).toBe('CASH_REGISTER_STATE_CONFLICT');
  });

  it('WHEN the answer to the initialization is lost and the register taken out of use THEN its receipts and data log are stored', async () => {
    await enterUser();
    const { id } = await createRegister();
    fake.state.loseAnswerTo = {
      method: 'PATCH',
      path: /\/cash-register\/[^/]+$/,
      to: 'INITIALIZED',
    };
    await setUp(id, 503);

    expect(await decommission(id)).toMatchObject({
      state: 'DECOMMISSIONED',
      serialNumber: 'FAKE-1',
    });

    expect(
      (await listReceipts(id)).map((r: { type: string }) => r.type),
    ).toEqual(expect.arrayContaining(['INITIALIZATION', 'DECOMMISSION']));
    expect(
      await db().registerExport.count({ where: { register_id: id } }),
    ).toBe(1);
  });

  async function waitingMovement(registerId: string) {
    const movement = await db().cashMovement.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        register_id: registerId,
        country: 'AT',
        number: 1,
        user_id: randomUUID(),
        started_at: new Date(),
        idempotency_key: randomUUID(),
      },
    });
    await db().cashMovement.update({
      where: { id: movement.id },
      data: { signing_state: 'PENDING' },
    });
    return movement.id;
  }

  async function bindFiscalRegister() {
    await db().fiscalRegister.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        legal_entity_id: entityId,
        provider: 'FISKALY_SIGN_AT_1_2_6',
        provider_cash_register_id: randomUUID(),
        provider_scu_id: randomUUID(),
        provider_state: 'INITIALIZED',
        env: 'TEST',
      },
    });
  }

  async function issueInvoice() {
    const customer = await seedInvoiceReadyCustomer(prisma, tenant.tenantId);
    const vehicle = await db().vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: customer.id,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        vin: `WVWZZZ1KZ8W${Date.now().toString().slice(-6)}`,
      },
    });
    return createWorkshopInvoiceViaApi(
      app,
      createTestAuthToken(app.get(AuthService), tenant),
      { customerId: customer.id, vehicleId: vehicle.id },
    );
  }

  const pay = (invoiceId: string, status: number) =>
    call('post', `/api/invoices/${invoiceId}/settlement`, status, {
      idempotencyKey: randomUUID(),
      method: 'CASH',
    });
});
