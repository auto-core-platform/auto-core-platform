import { randomBytes } from 'node:crypto';
import { RksvMode, TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { SIGN_DE_SECRETS } from '../src/cash-register/germany/fiskaly-sign-de-fake.test-fixtures.js';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import {
  createRegisterTse,
  deleteRegisterData,
} from './helpers/register-payment-fixtures.js';
import { createRoleBearer } from './helpers/role-session.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-4687: a German register is set up and taken out of use from ACP. */
describe('German register setup (e2e)', () => {
  const tse = createRegisterTse();
  const logged: string[] = [];
  const bodies: string[] = [];
  let suite: AccountingInvoiceSuite;
  let base: string;
  let originalKek: string | undefined;
  let salesToken: string;
  let adminToken: string;

  beforeAll(async () => {
    originalKek = process.env.SECRET_ENCRYPTION_KEY;
    process.env.SECRET_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    for (const stream of [process.stdout, process.stderr]) {
      const write = stream.write.bind(stream);
      stream.write = (chunk: string, ...rest: never[]) => {
        logged.push(String(chunk));
        return write(chunk, ...rest);
      };
    }
    suite = await setupAccountingInvoiceSuite('aut4687', 'DE', tse.configure);
    await suite.tenantPrisma.legalEntity.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: { rksv_mode: RksvMode.REQUIRED_ACP_TSE },
    });
    salesToken = await createRoleBearer(
      suite.app,
      suite.prisma,
      suite.tenant,
      suite.siteId,
      TenantMemberRole.SALES,
    );
    adminToken = await createRoleBearer(
      suite.app,
      suite.prisma,
      suite.tenant,
      suite.siteId,
      TenantMemberRole.ADMIN,
    );
    base = `/api/sites/${suite.siteId}/cash-registers`;
  });

  beforeEach(() => {
    tse.network.down = false;
  });

  afterAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = originalKek;
    await deleteRegisterData(suite.prisma, suite.tenant.tenantId);
    await suite.tenantPrisma.germanTseUnit.deleteMany({
      where: { tenant_id: suite.tenant.tenantId },
    });
    await teardownTestApp(suite.app);
  });

  async function send(
    method: 'get' | 'post',
    path: string,
    body?: object,
    token = suite.authToken,
  ) {
    const call = request(suite.app.getHttpServer())
      [method](`${base}${path}`)
      .set('Authorization', `Bearer ${token}`);
    const response = await (body ? call.send(body) : call);
    bodies.push(JSON.stringify(response.body));
    return response;
  }

  async function createRegister(name: string) {
    const response = await send('post', '', { name });
    expect(response.status).toBe(201);
    return response.body as { id: string; state: string };
  }

  const setUp = (id: string, token?: string) =>
    send('post', `/${id}/setup`, {}, token);

  const decommission = (id: string, token?: string) =>
    send('post', `/${id}/decommission`, {}, token);

  const units = () =>
    suite.tenantPrisma.germanTseUnit.findMany({
      where: { tenant_id: suite.tenant.tenantId },
      orderBy: { createdAt: 'asc' },
    });

  const tssCreations = () =>
    new Set(
      tse.fake.requests().filter((line) => /^PUT \/tss\/[^/]+$/.test(line)),
    );

  let workshopId: string;
  let counterId: string;

  it('WHEN the answer to the TSS creation is lost THEN a second try creates no second unit and finishes the setup', async () => {
    workshopId = (await createRegister('Werkstatt')).id;
    tse.fake.state.loseAnswerTo = { method: 'PUT', path: /^\/tss\/[^/]+$/ };

    const lost = await setUp(workshopId);
    expect(lost.status).toBe(503);
    expect(lost.body.code).toBe('CASH_REGISTER_TSE_UNAVAILABLE');

    const done = await setUp(workshopId);
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({
      state: 'ACTIVE',
      env: 'TEST',
      tse: { serialNumber: 'synthetic-tss-serial', endPending: false },
    });
    expect(tse.fake.tss.size).toBe(1);
    expect(tssCreations().size).toBe(1);
    expect(tse.fake.clients.size).toBe(1);
    expect(await units()).toHaveLength(1);
  });

  it('WHEN a register is set up THEN "Kassieren" takes a payment on it without any id entered by hand', async () => {
    const invoiceId = (await suite.createInvoice(true, 50)).id;
    const options = await request(suite.app.getHttpServer())
      .get(
        `/api/sites/${suite.siteId}/register-payments/options?invoiceId=${invoiceId}`,
      )
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(200);
    expect(options.body.registers).toEqual([
      expect.objectContaining({ id: workshopId }),
    ]);

    const opened = await request(suite.app.getHttpServer())
      .post(
        `/api/sites/${suite.siteId}/register-payments/registers/${workshopId}`,
      )
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send({
        idempotencyKey: '7d8b2f54-1f2a-4f43-9a2e-3f0b1c9d4e11',
        invoiceIds: [invoiceId],
      })
      .expect(200);
    expect(opened.body.tseAvailable).toBe(true);
  });

  it('WHEN a second register of the site is set up THEN it uses the same unit with its own client', async () => {
    counterId = (await createRegister('Teile')).id;
    const done = await setUp(counterId, adminToken);

    expect(done.status).toBe(200);
    expect(done.body.state).toBe('ACTIVE');
    expect(tse.fake.tss.size).toBe(1);
    expect(tse.fake.clients.size).toBe(2);
    expect(await units()).toHaveLength(1);
  });

  it.each(['setup', 'decommission'])(
    'WHEN accounting or sales call %s or the tax data THEN 403',
    async (step) => {
      for (const token of [salesToken, suite.accountingToken]) {
        const denied = await send('post', `/${workshopId}/${step}`, {}, token);
        expect(denied.status).toBe(403);
        const report = await send('get', '/tax-report', undefined, token);
        expect(report.status).toBe(403);
      }
    },
  );

  it('WHEN the owner opens the tax office data THEN it lists the TSE and every register', async () => {
    const report = await send('get', '/tax-report');

    expect(report.status).toBe(200);
    expect(report.body.units).toEqual([
      expect.objectContaining({
        serialNumber: 'synthetic-tss-serial',
        certificationId: 'BSI-K-TR-0000-SYNTHETIC',
        endedAt: null,
      }),
    ]);
    expect(
      report.body.registers.map((row: { name: string }) => row.name),
    ).toEqual(['Werkstatt', 'Teile']);
  });

  it('WHEN a register has an unsigned movement THEN it cannot be taken out of use', async () => {
    const movement = await suite.tenantPrisma.cashMovement.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, register_id: workshopId },
    });
    expect(movement.signing_state).toBe('DRAFT');

    const refused = await decommission(workshopId);

    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('CASH_REGISTER_RECEIPTS_WAITING');
    const row = await suite.tenantPrisma.cashRegister.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, id: workshopId },
    });
    expect(row.state).toBe('ACTIVE');
  });

  it('WHEN a signed or cancelled movement is not closed yet THEN the register stays in use', async () => {
    await suite.tenantPrisma.cashMovement.updateMany({
      where: { tenant_id: suite.tenant.tenantId, register_id: workshopId },
      data: { signing_state: 'CANCELLED', ended_at: new Date() },
    });

    const refused = await decommission(workshopId);

    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('CASH_REGISTER_NOT_CLOSED');
  });

  it('WHEN one of two registers is taken out of use THEN only its client ends and the TSS stays', async () => {
    const done = await decommission(counterId);

    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({
      state: 'DECOMMISSIONED',
      tse: { endPending: false },
    });
    expect([...tse.fake.tss.values()][0].state).toBe('INITIALIZED');
    expect(
      [...tse.fake.clients.values()].filter((c) => c.state === 'DEREGISTERED'),
    ).toHaveLength(1);
  });

  it('WHEN the last register is taken out of use THEN the TSS ends only after its export is stored', async () => {
    const closedAt = new Date();
    await suite.tenantPrisma.$transaction(async (tx) => {
      const site = await tx.cashRegister.findFirstOrThrow({
        where: { tenant_id: suite.tenant.tenantId, id: workshopId },
      });
      const closing = await tx.cashClosing.create({
        data: {
          tenant_id: suite.tenant.tenantId,
          site_id: site.site_id,
          register_id: workshopId,
          number: 1,
          period_start: closedAt,
          period_end: closedAt,
          opening_cash: 0,
          expected_cash: 0,
          counted_cash: 0,
          difference: 0,
          totals: {},
          user_id: 'e2e',
        },
      });
      await tx.cashMovement.updateMany({
        where: { tenant_id: suite.tenant.tenantId, register_id: workshopId },
        data: { closing_id: closing.id },
      });
    });

    const pending = await decommission(workshopId);
    expect(pending.status).toBe(409);
    expect(pending.body.code).toBe('CASH_REGISTER_CLOSINGS_NOT_TRANSFERRED');
    expect([...tse.fake.tss.values()][0].state).toBe('INITIALIZED');
    const list = await send('get', '');
    expect(list.body.registers[0]).toMatchObject({
      state: 'DECOMMISSIONED',
      tse: { endPending: true },
    });

    // AUT-4495: the closing reaches the DSFinV-K service before the TSS ends.
    tse.dsfinvk.completeClosings();
    const exporting = await decommission(workshopId);
    expect(exporting.body.code).toBe('CASH_REGISTER_TSE_EXPORT_PENDING');
    tse.dsfinvk.completeExports();
    const tsePending = await decommission(workshopId);
    expect(tsePending.body.code).toBe('CASH_REGISTER_TSE_EXPORT_PENDING');
    const [unit] = await units();
    tse.fake.completeExport(unit.export_id!);
    const done = await decommission(workshopId);

    expect(done.status).toBe(200);
    expect(done.body.tse).toMatchObject({ endPending: false });
    expect([...tse.fake.tss.values()][0].state).toBe('DISABLED');
    const [stored] = await units();
    expect(Buffer.from(stored.export_content!).toString()).toBe('TAR');
    expect(stored.export_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.disabled_at).not.toBeNull();
    const archived = await suite.tenantPrisma.germanRegisterArchive.findMany({
      where: { tenant_id: suite.tenant.tenantId, state: 'READY' },
      orderBy: { kind: 'asc' },
    });
    expect(archived.map((file) => [file.kind, file.month])).toEqual([
      ['TSE', 'FINAL'],
      ['DSFINVK', `FINAL:${stored.provider_tss_id}`],
    ]);
  });

  it('WHEN a new register follows a retired unit THEN it gets a new unit', async () => {
    const { id } = await createRegister('Neu');

    expect((await setUp(id)).status).toBe(200);
    expect(tse.fake.tss.size).toBe(2);
  });

  it('WHEN the TSE is not reachable THEN the register stays unset and takes no payment', async () => {
    const { id } = await createRegister('Offline');
    tse.network.down = true;

    const failed = await setUp(id);

    expect(failed.status).toBe(503);
    const list = await send('get', '');
    expect(
      list.body.registers.find((row: { id: string }) => row.id === id).state,
    ).toBe('PENDING_SETUP');
  });

  it('WHEN setup and decommission have run THEN no access data is in logs, errors or answers', async () => {
    tse.fake.state.refuse = {
      method: 'PUT',
      path: /^\/tss\/[^/]+\/client\//,
      status: 400,
      body: {
        code: JSON.stringify(SIGN_DE_SECRETS),
        message: JSON.stringify(SIGN_DE_SECRETS),
      },
    };
    const { id } = await createRegister('Refused');
    const refused = await setUp(id);
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe('CASH_REGISTER_TSE_REJECTED');

    const stored = await units();
    const adminPins = tse.fake.calls
      .map((call) => call.body?.new_admin_pin ?? call.body?.admin_pin)
      .filter((pin): pin is string => typeof pin === 'string');
    expect(adminPins.length).toBeGreaterThan(0);
    const seen = [...bodies, ...logged].join('\n');
    for (const secret of [...Object.values(SIGN_DE_SECRETS), ...adminPins]) {
      expect(seen).not.toContain(secret);
    }
    for (const unit of stored) {
      expect(unit.secrets_envelope).not.toContain(SIGN_DE_SECRETS.adminPuk);
    }
  });
});
