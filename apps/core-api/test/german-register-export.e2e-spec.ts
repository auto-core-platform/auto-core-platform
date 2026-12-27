import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { RksvMode, TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { GermanExportJob } from '../src/cash-register/germany/export/german-export.job.js';
import { germanDay } from '../src/cash-register/germany/export/german-archive.periods.js';
import { RequestContextService } from '../src/common/services/request-context.service.js';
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

type Overview = {
  closings: {
    closingId: string;
    number: number;
    state: string;
    error: string | null;
  }[];
  files: {
    id: string;
    kind: 'TSE' | 'DSFINVK';
    month: string | null;
    state: string;
    failure: string | null;
    checksum: string | null;
  }[];
};

/** AUT-4495: DSFinV-K and TSE export, archive (spec acceptance cases 17, 18 and 26). */
describe('German register export (e2e)', () => {
  const tse = createRegisterTse();
  const today = germanDay(new Date());
  let suite: AccountingInvoiceSuite;
  let salesToken: string;
  let techToken: string;
  let adminToken: string;
  let registerId: string;
  let originalKek: string | undefined;

  const server = () => request(suite.app.getHttpServer());
  const url = (path: string) => `/api/sites/${suite.siteId}${path}`;
  const post = (path: string, body: object, token = suite.authToken) =>
    server()
      .post(url(path))
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  const get = (path: string, token = suite.authToken) =>
    server().get(url(path)).set('Authorization', `Bearer ${token}`);
  const tenantWhere = () => ({ tenant_id: suite.tenant.tenantId });

  const overview = async (token = suite.authToken) =>
    (await get('/cash-register-exports', token).expect(200)).body as Overview;

  /** What the job does, at `now`. */
  const runJob = (now = new Date()) =>
    suite.app
      .get(RequestContextService)
      .runAsWorker(
        suite.tenant.tenantId,
        () =>
          suite.app
            .get(GermanExportJob)
            .runForTenant(suite.tenant.tenantId, now),
        { workerId: 'german-register-export' },
      );

  /** The provider has prepared every export it was asked for. */
  async function completeExports() {
    tse.dsfinvk.completeExports();
    const rows = await suite.tenantPrisma.germanRegisterArchive.findMany({
      where: { ...tenantWhere(), kind: 'TSE', state: 'REQUESTED' },
    });
    for (const row of rows) {
      tse.fake.completeExport(row.provider_export_id!);
    }
  }

  async function pay(unsigned = false) {
    const invoiceId = (await suite.createInvoice(true, 50)).id;
    const opened = await post(
      `/register-payments/registers/${registerId}`,
      { idempotencyKey: randomUUID(), invoiceIds: [invoiceId] },
    ).expect(200);
    const { id } = opened.body as { id: string };
    tse.network.down = unsigned;
    await post(`/register-payments/${id}/pay`, {
      lines: [{ invoiceId, amount: '119.00' }],
      cashAmount: '119.00',
      cardAmount: '0.00',
    }).expect(200);
    tse.network.down = false;
    return id;
  }

  async function closeDay() {
    const counted = await post(
      `/cash-book/registers/${registerId}/count`,
      {},
    ).expect(200);
    const { expectedCash } = counted.body as { expectedCash: string };
    const closed = await post(`/cash-book/registers/${registerId}/closings`, {
      idempotencyKey: randomUUID(),
      expected: expectedCash,
      counted: expectedCash,
    }).expect(200);
    return closed.body as { id: string; number: number };
  }

  const movements = () =>
    suite.tenantPrisma.cashMovement.findMany({
      where: tenantWhere(),
      orderBy: { number: 'asc' },
      include: { lines: true, tenders: true },
    });

  const closingRow = (id: string) =>
    suite.tenantPrisma.cashClosing.findFirstOrThrow({
      where: { ...tenantWhere(), id },
    });

  beforeAll(async () => {
    originalKek = process.env.SECRET_ENCRYPTION_KEY;
    process.env.SECRET_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    suite = await setupAccountingInvoiceSuite('aut4495', 'DE', tse.configure);
    await suite.tenantPrisma.legalEntity.updateMany({
      where: tenantWhere(),
      data: { rksv_mode: RksvMode.REQUIRED_ACP_TSE },
    });
    const bearer = (role: TenantMemberRole) =>
      createRoleBearer(
        suite.app,
        suite.prisma,
        suite.tenant,
        suite.siteId,
        role,
      );
    salesToken = await bearer(TenantMemberRole.SALES);
    techToken = await bearer(TenantMemberRole.TECH);
    adminToken = await bearer(TenantMemberRole.ADMIN);
    const created = await post('/cash-registers', { name: 'Werkstatt' }).expect(
      201,
    );
    registerId = (created.body as { id: string }).id;
    await post(`/cash-registers/${registerId}/setup`, {}).expect(200);
  });

  beforeEach(() => {
    tse.network.down = false;
    tse.dsfinvk.state.down = false;
    tse.dsfinvk.state.closingError = null;
  });

  afterAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = originalKek;
    await deleteRegisterData(suite.prisma, suite.tenant.tenantId);
    await suite.tenantPrisma.germanTseUnit.deleteMany({ where: tenantWhere() });
    await teardownTestApp(suite.app);
  });

  it('WHEN nothing was closed yet THEN the overview is empty', async () => {
    expect(await overview()).toEqual({ closings: [], files: [] });
  });

  it('case 17: WHEN the transfer of a closing fails THEN the register works on, the state is visible and the transfer is repeated', async () => {
    await pay();
    tse.dsfinvk.state.down = true;
    const closing = await closeDay();

    await runJob();
    expect((await overview()).closings).toEqual([
      expect.objectContaining({
        closingId: closing.id,
        state: 'PENDING',
        error: 'UNAVAILABLE',
      }),
    ]);
    // The register takes the next payment while the service is away.
    await pay();

    tse.dsfinvk.state.down = false;
    await runJob();
    expect((await overview()).closings[0]).toMatchObject({
      state: 'SENT',
      error: null,
    });
    tse.dsfinvk.completeClosings();
    await runJob();
    expect((await overview()).closings).toEqual([]);
    expect((await closingRow(closing.id)).export_state).toBe('COMPLETED');
    expect(tse.dsfinvk.registers.size).toBe(1);
  });

  it('case 18: WHEN a period has an unsigned movement THEN the export carries it with its error text', async () => {
    const unsignedId = await pay(true);
    const closing = await closeDay();
    await runJob();

    const sent = tse.dsfinvk.closings.get(closing.id)!.body as {
      transactions: {
        head: { transaction_export_id: string };
        security: { error_message?: string };
      }[];
    };
    const unsigned = sent.transactions.find(
      (row) => row.head.transaction_export_id === unsignedId,
    )!;
    const stored = await suite.tenantPrisma.cashMovement.findFirstOrThrow({
      where: { ...tenantWhere(), id: unsignedId },
    });
    expect(stored.error_text).toBeTruthy();
    expect(unsigned.security.error_message).toBe(stored.error_text);
    tse.dsfinvk.completeClosings();
    await runJob();
  });

  it('case 26: WHEN the export API answers ERROR THEN the reason is shown, an admin sends it again and the movements are unchanged', async () => {
    await pay();
    tse.dsfinvk.state.closingError = 'Unknown vat_definition_export_id';
    const closing = await closeDay();
    await runJob();
    await runJob();

    expect((await overview()).closings).toEqual([
      expect.objectContaining({
        state: 'ERROR',
        error: 'Unknown vat_definition_export_id',
      }),
    ]);
    const before = await movements();
    // An error waits for a person: the job does not send it again.
    const puts = () =>
      tse.dsfinvk.calls.filter((call) =>
        call.startsWith('PUT /cash_point_closings/'),
      ).length;
    const sentSoFar = puts();
    await runJob();
    expect(puts()).toBe(sentSoFar);

    const path = `/cash-register-exports/closings/${closing.id}/resend`;
    await post(path, {}, suite.accountingToken).expect(403);
    await post(path, {}, salesToken).expect(403);
    tse.dsfinvk.state.closingError = null;
    await post(path, {}, adminToken).expect(200);
    tse.dsfinvk.completeClosings();
    await runJob();

    expect((await overview()).closings).toEqual([]);
    expect((await closingRow(closing.id)).export_ref).not.toBeNull();
    expect(await movements()).toEqual(before);
    await post(path, {}, adminToken).expect(409);
  });

  it('WHEN accounting creates the files of a period THEN DSFinV-K file and TSE export can be downloaded with their checksum', async () => {
    await post(
      '/cash-register-exports',
      { from: today, to: today },
      suite.accountingToken,
    ).expect(200);
    await completeExports();
    await runJob();

    const { files } = await overview(suite.accountingToken);
    expect(files.map((file) => [file.kind, file.state]).sort()).toEqual([
      ['DSFINVK', 'READY'],
      ['TSE', 'READY'],
    ]);
    for (const file of files) {
      const download = await get(
        `/cash-register-exports/${file.id}/download`,
        suite.accountingToken,
      )
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(download.headers['content-disposition']).toMatch(
        file.kind === 'TSE' ? /tse-.*\.tar/ : /dsfinvk-.*\.zip/,
      );
      expect(
        createHash('sha256')
          .update(download.body as Buffer)
          .digest('hex'),
      ).toBe(file.checksum);
    }
  });

  it('WHEN sales or a mechanic try to export THEN 403', async () => {
    const [file] = (await overview()).files;
    for (const token of [salesToken, techToken]) {
      await get('/cash-register-exports', token).expect(403);
      await post(
        '/cash-register-exports',
        { from: today, to: today },
        token,
      ).expect(403);
      await get(`/cash-register-exports/${file.id}/download`, token).expect(403);
    }
  });

  it('WHEN the period ends before it starts or is no date THEN 400', async () => {
    const yesterday = new Date(Date.parse(today) - 86_400_000)
      .toISOString()
      .slice(0, 10);
    await post('/cash-register-exports', {
      from: today,
      to: yesterday,
    }).expect(400);
    await post('/cash-register-exports', {
      from: `${today.slice(0, 4)}-02-30`,
      to: today,
    }).expect(400);
  });

  it('WHEN the month is over THEN both files are archived; a failed run is visible and repeated', async () => {
    const now = new Date();
    const nextMonth = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 15),
    );
    const month = today.slice(0, 7);
    const monthly = async () =>
      (await overview()).files.filter((file) => file.month === month);

    tse.network.down = true;
    tse.dsfinvk.state.down = true;
    await runJob(nextMonth);
    expect(
      (await monthly()).map((file) => [file.kind, file.state, file.failure]),
    ).toEqual(
      expect.arrayContaining([
        ['TSE', 'REQUESTED', 'UNAVAILABLE'],
        ['DSFINVK', 'REQUESTED', 'UNAVAILABLE'],
      ]),
    );

    tse.network.down = false;
    tse.dsfinvk.state.down = false;
    await runJob(nextMonth);
    await completeExports();
    await runJob(nextMonth);

    const archived = await monthly();
    expect(archived.map((file) => [file.kind, file.state]).sort()).toEqual([
      ['DSFINVK', 'READY'],
      ['TSE', 'READY'],
    ]);
    expect(archived.every((file) => file.failure === null)).toBe(true);
    await expect(
      suite.tenantPrisma.germanRegisterArchive.updateMany({
        where: { ...tenantWhere(), id: archived[0].id },
        data: { sha256: 'changed' },
      }),
    ).rejects.toThrow(/never changes/);
  });
});
