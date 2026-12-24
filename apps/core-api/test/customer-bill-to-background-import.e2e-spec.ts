import { ImportCloudTasksService } from '../src/import/import-cloud-tasks.service.js';
import { signImportTaskPayload } from '../src/import/import-task.payload.js';
import { serializeCsv } from '../src/import/csv-parse.util.js';
import { INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { ImportJobStatus } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { isSchedulerEnabled } from '../src/scheduler/scheduler-enabled.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const WORKER_SECRET = 'customer-bill-to-background-e2e-secret';
const HEADERS = [
  'external_id',
  'type',
  'first_name',
  'last_name',
  'email',
  'bill_to_external_id',
];

function row(externalId: string, billTo = '', email = ''): string[] {
  return [externalId, 'PRIVATE', 'Synthetic', externalId, email, billTo];
}

describe('Customer import bill-to across background batches (AUT-4317, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let token: string;
  const saved: Record<string, string | undefined> = {};
  const env = {
    CLOUD_TASKS_WORKER_SECRET: WORKER_SECRET,
    IMPORT_SYNC_MAX_FILE_BYTES: '1',
    IMPORT_UPLOAD_STORAGE: 'local',
    CLOUD_TASKS_TARGET_BASE_URL: 'http://127.0.0.1:3000/api/',
    IMPORT_WORKER_BATCH_SIZE: '2',
  };

  beforeAll(async () => {
    for (const [key, value] of Object.entries(env)) {
      saved[key] = process.env[key];
      process.env[key] = value;
    }
    app = await createE2eApp((builder) =>
      builder.overrideProvider(ImportCloudTasksService).useValue({
        isEnabled: () => true,
        enqueueImportWorker: () => Promise.resolve(),
      }),
    );
    if (isSchedulerEnabled()) {
      app.get(SchedulerRegistry).deleteCronJob('import-job-worker-recovery');
    }
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut4317-bill-to');
    token = createTestAuthToken(app.get(AuthService), tenant);
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  const prisma = () => createTenantAwarePrisma(basePrisma, tenant.tenantId);

  async function runWorker(
    jobId: string,
    phase: 'dry_run' | 'apply',
    until: ImportJobStatus,
  ) {
    for (let attempt = 0; attempt < 40; attempt++) {
      await request(app.getHttpServer())
        .post(`/api/imports/${jobId}/worker`)
        .set('x-cloud-tasks-secret', WORKER_SECRET)
        .send(
          signImportTaskPayload(
            { tenantId: tenant.tenantId, jobId, phase },
            WORKER_SECRET,
          ),
        )
        .expect(204);
      const job = await prisma().importJob.findFirst({ where: { id: jobId } });
      if (job?.status === until) return;
    }
    throw new Error(`Import job did not reach ${until}`);
  }

  async function importInBackground(sourceSystem: string, rows: string[][]) {
    await prisma().importSource.createMany({
      skipDuplicates: true,
      data: {
        tenant_id: tenant.tenantId,
        key: sourceSystem,
        label: sourceSystem,
      },
    });
    const mapping = Object.fromEntries(HEADERS.map((h) => [h, h]));
    const response = await request(app.getHttpServer())
      .post('/api/imports')
      .set('Authorization', `Bearer ${token}`)
      .field('entityType', 'CUSTOMER')
      .field('sourceSystem', sourceSystem)
      .field('mapping', JSON.stringify(mapping))
      .attach(
        'file',
        Buffer.from(serializeCsv(HEADERS, rows, ';'), 'utf8'),
        'synthetic-import.csv',
      )
      .expect(201);
    const jobId = response.body.id as string;
    await runWorker(jobId, 'dry_run', ImportJobStatus.DRY_RUN_DONE);
    return jobId;
  }

  async function warningCodesById(jobId: string) {
    const rows = await prisma().importJobRow.findMany({
      where: { import_job_id: jobId },
    });
    return Object.fromEntries(
      rows.map((r) => [
        r.external_id,
        ((r.warnings_json ?? []) as { code: string }[]).map((w) => w.code),
      ]),
    );
  }

  async function apply(jobId: string) {
    await request(app.getHttpServer())
      .post(`/api/imports/${jobId}/apply`)
      .set('Authorization', `Bearer ${token}`)
      .expect(202);
    await runWorker(jobId, 'apply', ImportJobStatus.APPLIED);
  }

  async function billToOf(lastNames: string[]) {
    const customers = await prisma().customer.findMany({
      where: { tenant_id: tenant.tenantId },
      select: { id: true, last_name: true, default_bill_to_customer_id: true },
    });
    const nameById = new Map(customers.map((c) => [c.id, c.last_name]));
    return Object.fromEntries(
      customers
        .filter((c) => lastNames.includes(c.last_name))
        .map((c) => [
          c.last_name,
          nameById.get(c.default_bill_to_customer_id ?? '') ?? null,
        ]),
    );
  }

  describe('payer and customer in different batches', () => {
    let warnings: Record<string, string[]>;
    let billTo: Record<string, string | null>;

    beforeAll(async () => {
      const jobId = await importInBackground('batches', [
        row('PAYER-EARLY'),
        row('FILL-1'),
        row('C-LATER-PAYER', 'PAYER-LATE'),
        row('C-CHAIN', 'MIDDLE'),
        row('C-EARLIER-PAYER', 'PAYER-EARLY'),
        row('C-UNKNOWN', 'MISSING'),
        row('PAYER-LATE'),
        row('MIDDLE', 'PAYER-EARLY'),
      ]);
      warnings = await warningCodesById(jobId);
      await apply(jobId);
      billTo = await billToOf([
        'C-LATER-PAYER',
        'C-EARLIER-PAYER',
        'C-CHAIN',
        'C-UNKNOWN',
        'MIDDLE',
      ]);
    });

    it('links a payer from an earlier batch', () => {
      expect(warnings['C-EARLIER-PAYER']).toEqual([]);
      expect(billTo['C-EARLIER-PAYER']).toBe('PAYER-EARLY');
    });

    it('links a payer from a later batch', () => {
      expect(warnings['C-LATER-PAYER']).toEqual([]);
      expect(billTo['C-LATER-PAYER']).toBe('PAYER-LATE');
    });

    it('warns about a chain across batches and leaves the customer without bill-to', () => {
      expect(warnings['C-CHAIN']).toEqual(['CUSTOMER_BILL_TO_CHAIN']);
      expect(billTo['C-CHAIN']).toBeNull();
      expect(billTo.MIDDLE).toBe('PAYER-EARLY');
    });

    it('warns about a payer that is neither in the file nor in ACP', () => {
      expect(warnings['C-UNKNOWN']).toEqual([
        'CUSTOMER_BILL_TO_EXTERNAL_ID_UNKNOWN',
      ]);
      expect(billTo['C-UNKNOWN']).toBeNull();
    });

    it('finds a payer that only ACP knows from an earlier import', async () => {
      const jobId = await importInBackground('batches', [
        row('C-ACP-FILL-1'),
        row('C-ACP-FILL-2'),
        row('C-ACP-PAYER', 'PAYER-EARLY'),
      ]);
      expect((await warningCodesById(jobId))['C-ACP-PAYER']).toEqual([]);
    });
  });

  it('keeps the payer link when a row is planned again after a reconcile', async () => {
    const shared = 'shared@example.com';
    const jobId = await importInBackground('reconcile', [
      row('R-FIRST', '', shared),
      row('R-FILL-1'),
      row('R-FILL-2'),
      row('R-REPLANNED', 'R-PAYER', shared),
      row('R-FILL-3'),
      row('R-PAYER'),
    ]);

    const replanned = await prisma().importJobRow.findFirst({
      where: { import_job_id: jobId, external_id: 'R-REPLANNED' },
    });
    // Only a reconcile can see that row 1 already holds the e-mail.
    expect(JSON.stringify(replanned?.warnings_json)).toContain('EMAIL');
    expect(JSON.stringify(replanned?.warnings_json)).not.toContain('BILL_TO');
    expect(replanned?.normalized_json).toMatchObject({
      bill_to_external_id: 'R-PAYER',
    });
    await apply(jobId);
    expect(await billToOf(['R-REPLANNED'])).toEqual({
      'R-REPLANNED': 'R-PAYER',
    });
  });
});
