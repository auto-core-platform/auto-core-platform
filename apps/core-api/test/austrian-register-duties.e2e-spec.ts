import { randomBytes } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { RksvMode, TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { AUSTRIAN_SETUP_PROVIDER } from '../src/cash-register/austria/austrian-setup.types.js';
import { createFakeFiskalyAt } from '../src/cash-register/austria/fiskaly-at-fake.test-fixtures.js';
import { FiskalyAtSetupAdapter } from '../src/cash-register/austria/fiskaly-at-setup.adapter.js';
import { RegisterDutiesService } from '../src/cash-register/austria/register-duties.service.js';
import {
  viennaDay,
  viennaDayStart,
} from '../src/cash-register/austria/register-periods.js';
import { enableLegacyMigrationPurgeFlag } from '../src/prisma/fixtures/legacy-migration-purge-flag.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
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

const ALL_TIMERS_EXCEPT_DATE = [
  'nextTick',
  'setImmediate',
  'setTimeout',
  'setInterval',
  'clearImmediate',
  'clearTimeout',
  'clearInterval',
  'queueMicrotask',
  'hrtime',
  'performance',
] as const;

/**
 * The job takes its clock as an argument. Only the fake provider reads `Date`, so its clock is set around
 * each job run; all times derive from the year of the test run.
 */
describe('Austrian register duties (AUT-4500, e2e, fake provider)', () => {
  const original = {
    live: process.env.FISKALY_SIGN_AT_LIVE_ENABLED,
    kek: process.env.SECRET_ENCRYPTION_KEY,
  };
  const year = Number(viennaDay(new Date()).slice(0, 4));
  const at = (day: string) =>
    new Date(viennaDayStart(day).getTime() + 8 * 3_600_000);
  const december = at(`${year}-12-28`);
  const january = at(`${year + 1}-01-02`);
  let app: INestApplication;
  let prisma: PrismaService;
  let fake: ReturnType<typeof createFakeFiskalyAt>;
  let tenant: TestTenantResult;
  let siteId: string;

  beforeAll(async () => {
    process.env.FISKALY_SIGN_AT_LIVE_ENABLED = 'true';
    process.env.SECRET_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    const fetchImpl = ((input: string, init: RequestInit) =>
      fake.fetchImpl(input, init)) as typeof fetch;
    app = await createE2eApp((builder) =>
      builder.overrideProvider(AUSTRIAN_SETUP_PROVIDER).useFactory({
        factory: () =>
          new FiskalyAtSetupAdapter(fetchImpl, createFakeFiskalyAt().env),
      }),
    );
    prisma = app.get<PrismaService>(PrismaService);
  });

  beforeEach(async () => {
    fake = createFakeFiskalyAt();
    tenant = await createTestTenant(prisma, 'aut4500');
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    const { entity } = await seedReadySellerAndAccountingProfile(
      prisma,
      tenant.tenantId,
    );
    await db().legalEntity.update({
      where: { id: entity.id },
      data: { rksv_mode: RksvMode.REQUIRED_ACP_RKSV },
    });
  });

  afterEach(async () => {
    jest.useRealTimers();
    await runWithTenantContext(tenant.tenantId, () =>
      prisma.$transaction(async (tx) => {
        await enableLegacyMigrationPurgeFlag(tx);
        const where = { tenant_id: tenant.tenantId };
        await tx.registerExport.deleteMany({ where });
        await tx.registerReceipt.deleteMany({ where });
        await tx.cashRegister.deleteMany({ where });
        await tx.fiscalProviderAccount.deleteMany({ where });
      }),
    );
    await cleanupTestTenantGraph(prisma, tenant.tenantId).catch(
      () => undefined,
    );
  });

  afterAll(async () => {
    for (const [key, value] of [
      ['FISKALY_SIGN_AT_LIVE_ENABLED', original.live],
      ['SECRET_ENCRYPTION_KEY', original.kek],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await teardownTestApp(app, prisma);
  });

  const db = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const registersUrl = () => `/api/sites/${siteId}/cash-registers`;
  const server = (method: 'get' | 'post' | 'put', path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set(
        'Authorization',
        `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`,
      );

  /** A register set up and in use since `since`, with the start receipt of that day. */
  async function registerInUse(since: Date) {
    await server('put', `${registersUrl()}/finanzonline`)
      .send({ participantId: 'TEILNEHM4500', userId: 'kassen45', pin: 'pin45' })
      .expect(200);
    const { body } = await server('post', registersUrl())
      .send({ name: 'Werkstatt' })
      .expect(201);
    atProviderTime(since);
    await server('post', `${registersUrl()}/${body.id}/setup`).expect(200);
    jest.useRealTimers();
    await db().cashRegister.update({
      where: { id: body.id },
      data: { in_use_from: since },
    });
    return body.id as string;
  }

  function atProviderTime(now: Date) {
    jest.useFakeTimers({ doNotFake: [...ALL_TIMERS_EXCEPT_DATE], now });
  }

  async function runJob(now: Date) {
    atProviderTime(now);
    try {
      await runWithTenantContext(tenant.tenantId, () =>
        app.get(RegisterDutiesService).runForTenant(tenant.tenantId, now),
      );
    } finally {
      jest.useRealTimers();
    }
  }

  const receiptsOfType = (registerId: string, type: 'YEARLY_CLOSE') =>
    db().registerReceipt.findMany({
      where: { register_id: registerId, receipt_type: type },
    });
  const exportsOf = (registerId: string) =>
    db().registerExport.findMany({ where: { register_id: registerId } });
  const stored = (registerId: string) =>
    db().cashRegister.findFirstOrThrow({ where: { id: registerId } });
  const providerReceipts = () => [...fake.receipts.values()].flat();

  it('A11: a register without a payment since December has its checked annual receipt on 2 January, and a second run adds none', async () => {
    const id = await registerInUse(december);

    await runJob(january);
    await runJob(january);

    expect(await receiptsOfType(id, 'YEARLY_CLOSE')).toMatchObject([
      { check_result: 'OK' },
    ]);
    expect(providerReceipts().map((r) => r.receipt_type)).toEqual([
      'INITIALIZATION',
      'YEARLY_CLOSE',
      'NORMAL',
    ]);
    const [archive] = await exportsOf(id);
    expect(archive.period).toBe(`${year}-12`);
    expect(await exportsOf(id)).toHaveLength(1);
    expect(await stored(id)).toMatchObject({
      receipt_failure: null,
      export_failure: null,
    });
  });

  it('WHEN the answer to the signing is lost THEN the next run makes no second receipt', async () => {
    const id = await registerInUse(december);
    fake.state.loseAnswerTo = { method: 'PUT', path: /\/receipt\/[^/]+$/ };

    await runJob(january);
    expect((await stored(id)).receipt_failure).toBe('PROVIDER');
    await runJob(january);

    expect(providerReceipts()).toHaveLength(3);
    expect(await receiptsOfType(id, 'YEARLY_CLOSE')).toHaveLength(1);
    expect((await stored(id)).receipt_failure).toBeNull();
  });

  it('A12: a monthly export that fails is shown on the register, repeated and archived once', async () => {
    const id = await registerInUse(december);
    fake.state.unreachable = true;

    await runJob(january);

    expect(await exportsOf(id)).toEqual([]);
    const failed = await stored(id);
    expect(failed).toMatchObject({
      receipt_failure: 'PROVIDER',
      export_failure: 'PROVIDER',
    });
    const list = await server('get', registersUrl()).expect(200);
    expect(list.body.registers[0].duties).toMatchObject({
      exportFailure: 'PROVIDER',
      exportFailedAt: failed.export_failed_at!.toISOString(),
    });

    // The first failure keeps its time.
    await runJob(january);
    expect((await stored(id)).export_failed_at).toEqual(
      failed.export_failed_at,
    );

    fake.state.unreachable = false;
    await runJob(january);
    expect(await exportsOf(id)).toHaveLength(1);
    expect(await stored(id)).toMatchObject({
      export_failure: null,
      export_failed_at: null,
    });
  });

  it('WHEN the provider closes no period THEN the reason is kept on the register', async () => {
    const id = await registerInUse(december);
    fake.state.createsCloses = false;

    await runJob(january);

    expect((await stored(id)).receipt_failure).toBe('NO_CLOSE');
  });

  it('A11: the run at 00:17 Vienna on 1 January waits until the month has begun in UTC too, later runs sign once', async () => {
    const id = await registerInUse(december);
    const firstRun = new Date(
      viennaDayStart(`${year + 1}-01-01`).getTime() + 17 * 60_000,
    );
    const oneHourLater = new Date(firstRun.getTime() + 3_600_000);

    await runJob(firstRun);

    expect(providerReceipts()).toHaveLength(1);
    expect(await exportsOf(id)).toEqual([]);
    expect(await stored(id)).toMatchObject({ receipt_failure: null });

    await runJob(oneHourLater);
    await runJob(new Date(oneHourLater.getTime() + 3_600_000));

    expect(await receiptsOfType(id, 'YEARLY_CLOSE')).toHaveLength(1);
    expect(providerReceipts()).toHaveLength(3);
    expect(await exportsOf(id)).toHaveLength(1);
  });

  it('WHEN the provider had not begun the new year THEN a run on the next day signs again and gets the close', async () => {
    const id = await registerInUse(december);
    fake.state.periodLagMs = 8 * 3_600_000;
    const newYear = at(`${year + 1}-01-01`);

    await runJob(newYear);
    await runJob(newYear);

    expect((await stored(id)).receipt_failure).toBe('NO_CLOSE');
    expect(providerReceipts()).toHaveLength(2);

    await runJob(january);

    expect(await receiptsOfType(id, 'YEARLY_CLOSE')).toHaveLength(1);
    expect((await stored(id)).receipt_failure).toBeNull();
  });

  it('WHEN a month is archived THEN both files have a checksum and can not be changed', async () => {
    const id = await registerInUse(december);
    await runJob(january);
    const [archive] = await exportsOf(id);

    expect(archive.sha256).toHaveLength(64);
    expect(archive.receipts_sha256).toHaveLength(64);
    expect(
      JSON.parse(archive.receipts_content!).receipts[0].amounts.total,
    ).toBe('0.00');
    await expect(
      db().registerExport.update({
        where: { id: archive.id },
        data: { content: '{}' },
      }),
    ).rejects.toThrow('an archived register export never changes');
  });

  it('A20: owner and accounting download log and contents of a period with the same receipts; a technician gets 403', async () => {
    const id = await registerInUse(december);
    await runJob(january);
    const url = (part: string, from = `${year}-12-01`, to = `${year + 1}-01-31`) =>
      `${registersUrl()}/${id}/data-export?from=${from}&to=${to}&part=${part}`;
    const download = async (part: string) => {
      const response = await server('get', url(part)).expect(200);
      expect(response.headers['content-disposition']).toContain('attachment');
      return JSON.parse(response.text);
    };

    const log = await download('log');
    const contents = await download('receipts');

    expect(log['Belege-Gruppe'][0]['Belege-kompakt']).toHaveLength(3);
    expect(contents.receipts).toHaveLength(3);
    expect(contents.unmatchedReceipts).toEqual([]);

    // Before the register existed: both files are empty.
    const empty = await server(
      'get',
      url('receipts', `${year - 1}-01-01`, `${year - 1}-01-31`),
    ).expect(200);
    expect(JSON.parse(empty.text).receipts).toEqual([]);

    await server('get', url('log', `${year}-12-31`, `${year}-12-01`)).expect(
      400,
    );
    await server('get', url('log', `${year}-02-30`)).expect(400);

    for (const [role, status] of [
      ['ACCOUNTING', 200],
      ['TECH', 403],
    ] as const) {
      const member = await addMember(role);
      await request(app.getHttpServer())
        .get(url('log'))
        .set('Authorization', member)
        .expect(status);
    }
  });

  /** A member of the tenant who works at the site; returns the bearer header. */
  async function addMember(role: TenantMemberRole) {
    const firebaseUid = `aut4500-${role}-${tenant.tenantId}`;
    const email = `${role}-${tenant.tenantId}@example.com`.toLowerCase();
    const user = await prisma.user.create({
      data: {
        firebaseUid,
        email,
        firstName: role,
        active_tenant_id: tenant.tenantId,
        memberships: {
          create: { tenant_id: tenant.tenantId, role, is_active: true },
        },
      },
    });
    await db().siteMembership.create({
      data: { tenant_id: tenant.tenantId, site_id: siteId, user_id: user.id },
    });
    const token = createTestAuthToken(app.get(AuthService), {
      ...tenant,
      firebaseUid,
      email,
      role,
    });
    return `Bearer ${token}`;
  }
});
