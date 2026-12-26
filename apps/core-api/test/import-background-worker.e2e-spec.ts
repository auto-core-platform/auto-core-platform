import { INestApplication } from '@nestjs/common';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { ImportJobStatus, ImportRowAction } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { serializeCsv } from '../src/import/csv-parse.util.js';
import { ImportCloudTasksService } from '../src/import/import-cloud-tasks.service.js';
import { ImportJobStore } from '../src/import/import-job.store.js';
import { ImportService } from '../src/import/import.service.js';
import { ImportRecoveryService } from '../src/import/import-recovery.service.js';
import { readUploadRef } from '../src/import/import-job.worker-state.js';
import { RequestContextService } from '../src/common/services/request-context.service.js';
import { ImportUploadRetentionService } from '../src/import/import-upload-retention.service.js';
import { Prisma } from '@prisma/client';
import { SchedulerRegistry } from '@nestjs/schedule';
import { isSchedulerEnabled } from '../src/scheduler/scheduler-enabled.js';
import { signImportTaskPayload } from '../src/import/import-task.payload.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const WORKER_SECRET = 'import-background-worker-e2e-secret';

describe('Import background worker (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let token: string;
  let cloudTasks: { isEnabled: jest.Mock; enqueueImportWorker: jest.Mock };
  const saved: Record<string, string | undefined> = {};

  const customerMapping = {
    external_id: 'Kunden-Nr',
    type: 'Typ',
    first_name: 'Vorname',
    last_name: 'Nachname',
    email: 'E-Mail',
    phone: 'Telefon',
    vat_id: 'UID',
    address_country: 'Land',
  };

  const customerCsvHeaders = [
    'Kunden-Nr',
    'Typ',
    'Vorname',
    'Nachname',
    'E-Mail',
    'Telefon',
    'UID',
    'Land',
  ];

  beforeAll(async () => {
    cloudTasks = {
      isEnabled: jest.fn().mockReturnValue(true),
      enqueueImportWorker: jest.fn().mockResolvedValue(undefined),
    };

    const configure = (builder: TestingModuleBuilder) =>
      builder.overrideProvider(ImportCloudTasksService).useValue(cloudTasks);

    app = await createE2eApp(configure);
    // The tests call ImportRecoveryService.run() themselves. The every-minute cron would also call it
    // whenever a test spans a wall-clock minute, which broke "without waiting for recovery".
    if (isSchedulerEnabled()) {
      app.get(SchedulerRegistry).deleteCronJob('import-job-worker-recovery');
    }
    basePrisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    tenant = await createTestTenant(basePrisma, 'import-bg-worker');
    token = createTestAuthToken(auth, tenant);

    for (const key of [
      'CLOUD_TASKS_WORKER_SECRET',
      'IMPORT_SYNC_MAX_FILE_BYTES',
      'IMPORT_UPLOAD_STORAGE',
      'CLOUD_TASKS_TARGET_BASE_URL',
      'IMPORT_WORKER_BATCH_SIZE',
    ]) {
      saved[key] = process.env[key];
    }
    process.env.CLOUD_TASKS_WORKER_SECRET = WORKER_SECRET;
    process.env.IMPORT_SYNC_MAX_FILE_BYTES = '1';
    process.env.IMPORT_UPLOAD_STORAGE = 'local';
    process.env.CLOUD_TASKS_TARGET_BASE_URL = 'http://127.0.0.1:3000/api/';
    process.env.IMPORT_WORKER_BATCH_SIZE = '2';
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  const tenantPrisma = () =>
    createTenantAwarePrisma(basePrisma, tenant.tenantId);

  async function expectOneApplyPerRow(
    jobId: string,
    scope?: { tenantId: string; prisma: typeof tenantPrisma },
  ) {
    const tenantId = scope?.tenantId ?? tenant.tenantId;
    const prisma = scope?.prisma ?? tenantPrisma;
    const job = await prisma().importJob.findFirst({
      where: { id: jobId, tenant_id: tenantId },
    });
    const totals = job?.totals_json as {
      rows: number;
      create: number;
      error: number;
    };
    expect(job?.status).toBe(ImportJobStatus.APPLIED);
    expect(totals.rows).toBe(3);
    expect(totals.create).toBe(3);
    expect(totals.error).toBe(0);

    const errorRowCount = await prisma().importJobRow.count({
      where: { import_job_id: jobId, action: ImportRowAction.ERROR },
    });
    expect(errorRowCount).toBe(0);

    const mappings = await prisma().externalIdMapping.findMany({
      where: {
        tenant_id: tenantId,
        source_system: 'legacy-dms',
        first_seen_import_job_id: jobId,
      },
      select: { external_id: true },
    });
    expect(mappings).toHaveLength(3);
    expect(new Set(mappings.map((mapping) => mapping.external_id)).size).toBe(
      3,
    );
  }

  async function runDryRunUntilDone(jobId: string, timeoutMs = 60_000) {
    const deadline = Date.now() + timeoutMs;
    let job = await tenantPrisma().importJob.findFirst({
      where: { id: jobId },
    });
    while (
      Date.now() < deadline &&
      job?.status !== ImportJobStatus.DRY_RUN_DONE
    ) {
      await deliverWorker(jobId, 'dry_run').expect(204);
      job = await tenantPrisma().importJob.findFirst({ where: { id: jobId } });
    }
    return job;
  }

  async function runApplyUntilDone(jobId: string, timeoutMs = 60_000) {
    const deadline = Date.now() + timeoutMs;
    let job = await tenantPrisma().importJob.findFirst({
      where: { id: jobId },
    });
    while (Date.now() < deadline && job?.status === ImportJobStatus.APPLYING) {
      await deliverWorker(jobId, 'apply').expect(204);
      job = await tenantPrisma().importJob.findFirst({ where: { id: jobId } });
    }
    return job;
  }

  const deliverWorker = (
    jobId: string,
    phase: 'dry_run' | 'apply',
    tenantId = tenant.tenantId,
  ) =>
    request(app.getHttpServer())
      .post(`/api/imports/${jobId}/worker`)
      .set('x-cloud-tasks-secret', WORKER_SECRET)
      .set('x-tenant-id', 'ignored-tenant-header')
      .send(signImportTaskPayload({ tenantId, jobId, phase }, WORKER_SECRET));

  function customerCsv(rows: string[][]) {
    return Buffer.from(serializeCsv(customerCsvHeaders, rows, ';'), 'utf8');
  }

  async function uploadBackgroundJob(
    rows: string[][],
    fileName = 'background.csv',
    authToken = token,
  ) {
    const csv = customerCsv(rows);
    const response = await request(app.getHttpServer())
      .post('/api/imports')
      .set('Authorization', `Bearer ${authToken}`)
      .field('entityType', 'CUSTOMER')
      .field('sourceSystem', 'legacy-dms')
      .field('mapping', JSON.stringify(customerMapping))
      .attach('file', csv, fileName)
      .expect(201);
    return response.body.id as string;
  }

  it('AUT-3488: counts loss prices over all batches and applies them after the confirmation', async () => {
    const mapping = {
      external_id: 'external_id',
      sku: 'sku',
      name: 'name',
      unit: 'unit',
      cost_price: 'cost_price',
      retail_price: 'retail_price',
    };
    const csv = [
      Object.values(mapping).join(';'),
      'BG-LOSS-1;BG-LOSS-1;Below cost;pcs;12.50;10.00',
      'BG-LOSS-2;BG-LOSS-2;With markup;pcs;10.00;15.00',
      'BG-LOSS-3;BG-LOSS-3;No markup;pcs;10.00;10.00',
    ].join('\n');
    const upload = await request(app.getHttpServer())
      .post('/api/imports')
      .set('Authorization', `Bearer ${token}`)
      .field('entityType', 'PART')
      .field('sourceSystem', 'legacy-dms')
      .field('mapping', JSON.stringify(mapping))
      .attach('file', Buffer.from(csv, 'utf8'), 'parts.csv')
      .expect(201);
    const jobId = upload.body.id as string;
    const counts = { price_below_cost: 1, price_no_markup: 1 };

    const dryRunDone = await runDryRunUntilDone(jobId);
    expect(dryRunDone?.status).toBe(ImportJobStatus.DRY_RUN_DONE);
    expect(dryRunDone?.totals_json).toMatchObject(counts);

    const apply = (body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .post(`/api/imports/${jobId}/apply`)
        .set('Authorization', `Bearer ${token}`)
        .send(body);
    await apply({}).expect(400);
    await apply({ accept_all_price_losses: true }).expect(202);

    const applied = await runApplyUntilDone(jobId);
    expect(applied?.status).toBe(ImportJobStatus.APPLIED);
    expect(applied?.totals_json).toMatchObject({ create: 3, ...counts });
  });

  it('resumes reconcile after a partial worker chunk and finishes dry-run', async () => {
    const jobId = await uploadBackgroundJob([
      ['BG-RES-1', 'PRIVATE', 'A', 'One', 'resume@example.com', '', '', 'AT'],
      ['BG-RES-2', 'PRIVATE', 'B', 'Two', 'other2@example.com', '', '', 'AT'],
      ['BG-RES-3', 'PRIVATE', 'C', 'Three', 'other3@example.com', '', '', 'AT'],
      ['BG-RES-1', 'PRIVATE', 'A', 'One', 'resume@example.com', '', '', 'AT'],
    ]);

    await deliverWorker(jobId, 'dry_run').expect(204);
    await deliverWorker(jobId, 'dry_run').expect(204);
    const mid = await tenantPrisma().importJob.findFirst({
      where: { id: jobId },
    });
    const midWorker = (
      mid?.options_json as { worker?: { dry_run_reconcile_active?: boolean } }
    ).worker;
    expect(midWorker?.dry_run_reconcile_active).toBe(true);

    const dryRunDone = await runDryRunUntilDone(jobId);
    expect(dryRunDone?.status).toBe(ImportJobStatus.DRY_RUN_DONE);
    const totals = dryRunDone?.totals_json as { error: number };
    expect(totals.error).toBe(1);
  });

  it('reconciles a far-apart duplicate customer number without loading the full row span', async () => {
    const jobId = await uploadBackgroundJob([
      ['BG-FAR-1', 'PRIVATE', 'A', 'One', 'far@example.com', '', '', 'AT'],
      ['BG-FAR-2', 'PRIVATE', 'B', 'Two', 'other@example.com', '', '', 'AT'],
      ['BG-FAR-3', 'PRIVATE', 'C', 'Three', 'third@example.com', '', '', 'AT'],
      ['BG-FAR-4', 'PRIVATE', 'D', 'Two', 'fourth@example.com', '', '', 'AT'],
      ['BG-FAR-1', 'PRIVATE', 'A', 'One', 'far@example.com', '', '', 'AT'],
    ]);

    const dryRunDone = await runDryRunUntilDone(jobId);
    expect(dryRunDone?.status).toBe(ImportJobStatus.DRY_RUN_DONE);
    const rows = await tenantPrisma().importJobRow.findMany({
      where: { import_job_id: jobId },
      orderBy: { row_no: 'asc' },
    });
    expect(rows[4].action).toBe(ImportRowAction.ERROR);
    expect(JSON.stringify(rows[4].errors_json)).toContain(
      'Duplicate external_id in file (first seen on row 1)',
    );
  });

  it('reconciles a cross-batch shared email to match sync dry-run', async () => {
    const jobId = await uploadBackgroundJob([
      ['BG-DUP-1', 'PRIVATE', 'Erika', 'Eins', 'dup@example.com', '', '', 'AT'],
      [
        'BG-DUP-2',
        'PRIVATE',
        'Franz',
        'Zwei',
        'other@example.com',
        '',
        '',
        'AT',
      ],
      [
        'BG-DUP-3',
        'PRIVATE',
        'Gabi',
        'Drei',
        'third@example.com',
        '',
        '',
        'AT',
      ],
      ['BG-DUP-4', 'PRIVATE', 'Erika', 'Eins', 'dup@example.com', '', '', 'AT'],
    ]);

    const dryRunDone = await runDryRunUntilDone(jobId);
    expect(dryRunDone?.status).toBe(ImportJobStatus.DRY_RUN_DONE);
    const totals = dryRunDone?.totals_json as {
      create: number;
      error: number;
      shared_email: number;
    };
    expect(totals.create).toBe(4);
    expect(totals.error).toBe(0);
    expect(totals.shared_email).toBe(1);

    const rows = await tenantPrisma().importJobRow.findMany({
      where: { import_job_id: jobId },
      orderBy: { row_no: 'asc' },
    });
    expect(rows[3].action).toBe(ImportRowAction.CREATE);
    expect(rows[3].normalized_json).toMatchObject({ email: 'dup@example.com' });
  });

  it('AUT-4329: rejects overlapping standard times that sit in different batches', async () => {
    await tenantPrisma().laborOperation.create({
      data: {
        tenant_id: tenant.tenantId,
        code: 'EX-001',
        description: 'Synthetic operation',
        standard_aw: 1,
        hourly_rate: 100,
      },
    });
    const headers = [
      'external_id',
      'make',
      'code',
      'model',
      'year_from',
      'year_to',
      'engine_code',
      'standard_aw',
    ];
    const row = (id: string, model: string, from: string, to: string) => [
      id,
      'Example Make',
      '001',
      model,
      from,
      to,
      '',
      '1,50',
    ];
    const csv = serializeCsv(
      headers,
      [
        row('BG-ST-1', 'Model A', '2010', '2015'),
        row('BG-ST-2', 'Model B', '2010', '2015'),
        row('BG-ST-3', 'Model C', '2010', '2015'),
        row('BG-ST-4', 'Model A', '2014', '2018'),
      ],
      ';',
    );
    const response = await request(app.getHttpServer())
      .post('/api/imports')
      .set('Authorization', `Bearer ${token}`)
      .field('entityType', 'LABOR_STANDARD_TIME')
      .field('sourceSystem', 'legacy-dms')
      .field(
        'mapping',
        JSON.stringify(Object.fromEntries(headers.map((h) => [h, h]))),
      )
      .attach('file', Buffer.from(csv, 'utf8'), 'times.csv')
      .expect(201);
    const jobId = response.body.id as string;

    const dryRunDone = await runDryRunUntilDone(jobId);

    expect(dryRunDone?.status).toBe(ImportJobStatus.DRY_RUN_DONE);
    const rows = await tenantPrisma().importJobRow.findMany({
      where: { import_job_id: jobId },
      orderBy: { row_no: 'asc' },
    });
    expect(rows.map((r) => r.action)).toEqual([
      ImportRowAction.CREATE,
      ImportRowAction.CREATE,
      ImportRowAction.CREATE,
      ImportRowAction.ERROR,
    ]);
    expect(JSON.stringify(rows[3].errors_json)).toContain(
      'IMPORT_LABOR_FITMENT_OVERLAP',
    );
  });

  it('AUT-3476: keeps a second person with the same e-mail from a later batch as an own customer', async () => {
    const jobId = await uploadBackgroundJob([
      ['BG-FAM-1', 'PRIVATE', 'Anna', 'Mayr', 'fam@example.com', '', '', 'AT'],
      ['BG-FAM-2', 'PRIVATE', 'B', 'Two', 'fam2@example.com', '', '', 'AT'],
      ['BG-FAM-3', 'PRIVATE', 'C', 'Three', 'fam3@example.com', '', '', 'AT'],
      ['BG-FAM-4', 'PRIVATE', 'Bernd', 'Mayr', 'fam@example.com', '', '', 'AT'],
    ]);

    const dryRunDone = await runDryRunUntilDone(jobId);
    expect(dryRunDone?.status).toBe(ImportJobStatus.DRY_RUN_DONE);
    const rows = await tenantPrisma().importJobRow.findMany({
      where: { import_job_id: jobId },
      orderBy: { row_no: 'asc' },
    });
    expect(rows[3].action).toBe(ImportRowAction.CREATE);
    expect(rows[3].normalized_json).toMatchObject({
      email: 'fam@example.com',
      email_match: { name: 'Anna Mayr', external_id: 'BG-FAM-1' },
    });
  });

  it('runs background dry-run and apply through the signed worker route', async () => {
    const jobId = await uploadBackgroundJob([
      ['BG-1', 'PRIVATE', 'Erika', 'Eins', 'bg1@example.com', '', '', 'AT'],
      ['BG-2', 'PRIVATE', 'Franz', 'Zwei', 'bg2@example.com', '', '', 'AT'],
      ['BG-3', 'PRIVATE', 'Gabi', 'Drei', 'bg3@example.com', '', '', 'AT'],
    ]);

    await deliverWorker(jobId, 'dry_run').expect(204);
    await deliverWorker(jobId, 'dry_run').expect(204);

    const dryRunDone = await tenantPrisma().importJob.findFirst({
      where: { id: jobId },
    });
    expect(dryRunDone?.status).toBe(ImportJobStatus.DRY_RUN_DONE);
    expect(
      readUploadRef(dryRunDone?.options_json as Record<string, unknown>),
    ).toBeTruthy();

    const rowCount = await tenantPrisma().importJobRow.count({
      where: { import_job_id: jobId },
    });
    expect(rowCount).toBeGreaterThan(0);

    await request(app.getHttpServer())
      .post(`/api/imports/${jobId}/apply`)
      .set('Authorization', `Bearer ${token}`)
      .expect(202);

    await deliverWorker(jobId, 'apply').expect(204);

    await expectOneApplyPerRow(jobId);
  });

  it('answers a re-apply on a running import with 202 instead of IMPORT_APPLY_IN_PROGRESS', async () => {
    const jobId = await uploadBackgroundJob([
      [
        'BG-LIVE-1',
        'PRIVATE',
        'Lena',
        'Live',
        'live1@example.com',
        '',
        '',
        'AT',
      ],
      [
        'BG-LIVE-2',
        'PRIVATE',
        'Luis',
        'Live',
        'live2@example.com',
        '',
        '',
        'AT',
      ],
    ]);

    const dryRunDone = await runDryRunUntilDone(jobId);
    expect(dryRunDone?.status).toBe(ImportJobStatus.DRY_RUN_DONE);

    const leaseUntil = new Date(Date.now() + 5 * 60_000).toISOString();
    await tenantPrisma().importJob.update({
      where: { id: jobId },
      data: {
        status: ImportJobStatus.APPLYING,
        options_json: {
          ...(dryRunDone?.options_json as Record<string, unknown>),
          worker: {
            phase: 'apply',
            lease_token: 'live-apply-lease',
            lease_until: leaseUntil,
            processed_rows: 0,
            started_at: new Date().toISOString(),
          },
        },
      },
    });

    const response = await request(app.getHttpServer())
      .post(`/api/imports/${jobId}/apply`)
      .set('Authorization', `Bearer ${token}`)
      .expect(202);

    expect(response.body.status).toBe(ImportJobStatus.APPLYING);
    expect(response.body.code).toBeUndefined();
    expect(response.body.leaseExpiresAt).toBeUndefined();
  });

  describe('overlapping apply (isolated tenant)', () => {
    let overlapTenant: Awaited<ReturnType<typeof createTestTenant>>;
    let overlapToken: string;

    const overlapPrisma = () =>
      createTenantAwarePrisma(basePrisma, overlapTenant.tenantId);

    beforeAll(async () => {
      overlapTenant = await createTestTenant(basePrisma, 'import-bg-overlap');
      overlapToken = createTestAuthToken(app.get(AuthService), overlapTenant);
    });

    afterAll(async () => {
      await cleanupTestTenantGraph(basePrisma, overlapTenant.tenantId);
    });

    it('applies each row once when two worker attempts overlap on apply', async () => {
      const scope = {
        tenantId: overlapTenant.tenantId,
        prisma: overlapPrisma,
      };
      const jobId = await uploadBackgroundJob(
        [
          ['BG-1', 'PRIVATE', 'Erika', 'Eins', 'bg1@example.com', '', '', 'AT'],
          ['BG-2', 'PRIVATE', 'Franz', 'Zwei', 'bg2@example.com', '', '', 'AT'],
          ['BG-3', 'PRIVATE', 'Gabi', 'Drei', 'bg3@example.com', '', '', 'AT'],
        ],
        'background-overlap.csv',
        overlapToken,
      );

      const dryRunDeadline = Date.now() + 60_000;
      let dryRunJob = await overlapPrisma().importJob.findFirst({
        where: { id: jobId },
      });
      while (
        Date.now() < dryRunDeadline &&
        dryRunJob?.status !== ImportJobStatus.DRY_RUN_DONE
      ) {
        await deliverWorker(jobId, 'dry_run', overlapTenant.tenantId).expect(
          204,
        );
        dryRunJob = await overlapPrisma().importJob.findFirst({
          where: { id: jobId },
        });
      }
      const dryRunRowCount = await overlapPrisma().importJobRow.count({
        where: { import_job_id: jobId },
      });
      expect(dryRunJob?.status).toBe(ImportJobStatus.DRY_RUN_DONE);
      expect(dryRunRowCount).toBe(3);

      const plannedCreates = await overlapPrisma().importJobRow.count({
        where: {
          import_job_id: jobId,
          action: ImportRowAction.CREATE,
        },
      });
      expect(plannedCreates).toBe(3);

      await request(app.getHttpServer())
        .post(`/api/imports/${jobId}/apply`)
        .set('Authorization', `Bearer ${overlapToken}`)
        .expect(202);

      await Promise.all([
        deliverWorker(jobId, 'apply', overlapTenant.tenantId).expect(204),
        deliverWorker(jobId, 'apply', overlapTenant.tenantId).expect(204),
      ]);

      const deadline = Date.now() + 60_000;
      let applied = await overlapPrisma().importJob.findFirst({
        where: { id: jobId },
      });
      while (
        Date.now() < deadline &&
        applied?.status !== ImportJobStatus.APPLIED
      ) {
        await Promise.all([
          deliverWorker(jobId, 'apply', overlapTenant.tenantId).expect(204),
          deliverWorker(jobId, 'apply', overlapTenant.tenantId).expect(204),
        ]);
        applied = await overlapPrisma().importJob.findFirst({
          where: { id: jobId },
        });
      }

      await expectOneApplyPerRow(jobId, scope);
    });
  });

  it('recovery picks up a stale APPLYING job in the correct tenant context', async () => {
    const jobId = await uploadBackgroundJob(
      [
        [
          'BG-REC-1',
          'PRIVATE',
          'Rita',
          'Recovery',
          'bgrec1@example.com',
          '',
          '',
          'AT',
        ],
        [
          'BG-REC-2',
          'PRIVATE',
          'Stefan',
          'Recovery',
          'bgrec2@example.com',
          '',
          '',
          'AT',
        ],
        [
          'BG-REC-3',
          'PRIVATE',
          'Tina',
          'Recovery',
          'bgrec3@example.com',
          '',
          '',
          'AT',
        ],
      ],
      'background-recovery.csv',
    );
    const existing = await tenantPrisma().importJob.findFirst({
      where: { id: jobId },
    });
    const options = (existing?.options_json ?? {}) as Record<string, unknown>;
    const worker = (options.worker ?? {}) as Record<string, unknown>;

    await tenantPrisma().importJob.updateMany({
      where: { id: jobId },
      data: {
        status: ImportJobStatus.APPLYING,
        worker_handoff_at: new Date(0),
        options_json: {
          ...options,
          worker: {
            ...worker,
            phase: 'dry_run',
            lease_token: 'stale-lease',
            lease_until: new Date(0).toISOString(),
            processed_rows: 0,
          },
        },
      },
    });

    await app.get(ImportRecoveryService).run();
    expect(cloudTasks.enqueueImportWorker).toHaveBeenCalled();

    const deadline = Date.now() + 60_000;
    let job = await tenantPrisma().importJob.findFirst({
      where: { id: jobId },
    });
    while (
      Date.now() < deadline &&
      job?.status !== ImportJobStatus.DRY_RUN_DONE
    ) {
      await deliverWorker(jobId, 'dry_run').expect(204);
      job = await tenantPrisma().importJob.findFirst({ where: { id: jobId } });
    }
    expect(job?.status).toBe(ImportJobStatus.DRY_RUN_DONE);
    const rows = await tenantPrisma().importJobRow.count({
      where: { import_job_id: jobId },
    });
    expect(rows).toBeGreaterThan(0);
  });

  it('completes multi-chunk dry-run handoffs without waiting for recovery', async () => {
    const recoveryRun = jest.spyOn(app.get(ImportRecoveryService), 'run');
    const jobId = await uploadBackgroundJob([
      ['MC-1', 'PRIVATE', 'A', 'One', 'mc1@example.com', '', '', 'AT'],
      ['MC-2', 'PRIVATE', 'B', 'Two', 'mc2@example.com', '', '', 'AT'],
      ['MC-3', 'PRIVATE', 'C', 'Three', 'mc3@example.com', '', '', 'AT'],
      ['MC-4', 'PRIVATE', 'D', 'Four', 'mc4@example.com', '', '', 'AT'],
      ['MC-5', 'PRIVATE', 'E', 'Five', 'mc5@example.com', '', '', 'AT'],
    ]);

    const job = await runDryRunUntilDone(jobId);
    expect(job?.status).toBe(ImportJobStatus.DRY_RUN_DONE);
    expect(recoveryRun).not.toHaveBeenCalled();
    recoveryRun.mockRestore();
  });

  it('resumes after a transaction timeout without ERROR rows', async () => {
    const jobId = await uploadBackgroundJob([
      ['TX-1', 'PRIVATE', 'T', 'One', 'tx1@example.com', '', '', 'AT'],
      ['TX-2', 'PRIVATE', 'T', 'Two', 'tx2@example.com', '', '', 'AT'],
      ['TX-3', 'PRIVATE', 'T', 'Three', 'tx3@example.com', '', '', 'AT'],
    ]);
    const importService = app.get(ImportService);
    const store = (importService as unknown as { jobStore: ImportJobStore })
      .jobStore;
    const realAppend = store.appendDryRunRows.bind(store);
    let appendAttempts = 0;
    const appendSpy = jest
      .spyOn(store, 'appendDryRunRows')
      .mockImplementation(async (...args) => {
        appendAttempts += 1;
        if (appendAttempts === 1) {
          throw new Prisma.PrismaClientKnownRequestError(
            'Transaction API error: Unable to start a transaction in the given time.',
            { code: 'P2028', clientVersion: 'test' },
          );
        }
        return realAppend(...args);
      });

    const job = await runDryRunUntilDone(jobId);
    expect(job?.status).toBe(ImportJobStatus.DRY_RUN_DONE);
    const errorRows = await tenantPrisma().importJobRow.count({
      where: { import_job_id: jobId, action: ImportRowAction.ERROR },
    });
    expect(errorRows).toBe(0);
    appendSpy.mockRestore();
  });

  it('does not duplicate dry-run rows when parallel workers run after lease loss', async () => {
    const jobId = await uploadBackgroundJob([
      ['KILL-1', 'PRIVATE', 'K', 'One', 'kill1@example.com', '', '', 'AT'],
      ['KILL-2', 'PRIVATE', 'K', 'Two', 'kill2@example.com', '', '', 'AT'],
      ['KILL-3', 'PRIVATE', 'K', 'Three', 'kill3@example.com', '', '', 'AT'],
    ]);
    await deliverWorker(jobId, 'dry_run').expect(204);
    const mid = await tenantPrisma().importJob.findFirst({
      where: { id: jobId },
    });
    const options = (mid?.options_json ?? {}) as Record<string, unknown>;
    const worker = (options.worker ?? {}) as Record<string, unknown>;
    await tenantPrisma().importJob.updateMany({
      where: { id: jobId },
      data: {
        options_json: {
          ...options,
          worker: {
            ...worker,
            lease_until: new Date(0).toISOString(),
          },
        },
      },
    });

    await Promise.all([
      deliverWorker(jobId, 'dry_run').expect(204),
      deliverWorker(jobId, 'dry_run').expect(204),
    ]);

    const job = await runDryRunUntilDone(jobId);
    expect(job?.status).toBe(ImportJobStatus.DRY_RUN_DONE);
    const rowCount = await tenantPrisma().importJobRow.count({
      where: { import_job_id: jobId },
    });
    expect(rowCount).toBe(3);
  });

  it('purges uploads only for terminal jobs older than retention', async () => {
    const jobId = await uploadBackgroundJob([
      ['PURGE-1', 'PRIVATE', 'P', 'One', 'purge1@example.com', '', '', 'AT'],
    ]);
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    await tenantPrisma().importJob.updateMany({
      where: { id: jobId },
      data: {
        status: ImportJobStatus.FAILED,
        failed_at: eightDaysAgo,
      },
    });
    await app
      .get(RequestContextService)
      .runAsWorker(
        tenant.tenantId,
        () =>
          app
            .get(ImportUploadRetentionService)
            .purgeForTenant(tenant.tenantId, new Date()),
        { workerId: 'import-upload-retention-e2e' },
      );
    const refreshed = await tenantPrisma().importJob.findFirst({
      where: { id: jobId },
    });
    expect(
      readUploadRef(refreshed?.options_json as Record<string, unknown>),
    ).toBeNull();
  });

  async function syncDryRunAndApplyCsv(
    entityType: string,
    headers: string[],
    rows: string[][],
    delimiter: ',' | ';' = ',',
  ) {
    const mapping = Object.fromEntries(
      headers.map((header) => [header, header]),
    );
    const csv = Buffer.from(serializeCsv(headers, rows, delimiter), 'utf8');
    const created = await request(app.getHttpServer())
      .post('/api/imports')
      .set('Authorization', `Bearer ${token}`)
      .field('entityType', entityType)
      .field('sourceSystem', 'legacy-dms')
      .field('mapping', JSON.stringify(mapping))
      .attach('file', csv, `${entityType}-seed.csv`)
      .expect(201);
    const jobId = created.body.id as string;
    const dryRunDone = await runDryRunUntilDone(jobId);
    expect(dryRunDone?.status).toBe(ImportJobStatus.DRY_RUN_DONE);
    await request(app.getHttpServer())
      .post(`/api/imports/${jobId}/apply`)
      .set('Authorization', `Bearer ${token}`)
      .expect(202);
    const applied = await runApplyUntilDone(jobId);
    expect(applied?.status).toBe(ImportJobStatus.APPLIED);
    return jobId;
  }

  it('marks an apply-time OWNER overlap as ERROR while siblings still apply', async () => {
    const sourceSystem = 'legacy-dms';
    const customerHeaders = [
      'external_id',
      'type',
      'first_name',
      'last_name',
      'email',
    ];
    await syncDryRunAndApplyCsv('CUSTOMER', customerHeaders, [
      ['BG-CUST-A', 'PRIVATE', 'Owner', 'Alpha', 'bg-owner-a@example.com'],
      ['BG-CUST-B', 'PRIVATE', 'Driver', 'Beta', 'bg-driver-b@example.com'],
    ]);
    const vehicleHeaders = [
      'external_id',
      'vin',
      'plate',
      'make',
      'model',
      'year',
      'first_registration_date',
    ];
    await syncDryRunAndApplyCsv('VEHICLE', vehicleHeaders, [
      [
        'BG-VEH-1',
        '1HGCM82633A004399',
        'W-BG-1',
        'Bg',
        'Worker',
        '2020',
        '2019-06-01',
      ],
    ]);
    const customerA = await tenantPrisma().externalIdMapping.findFirstOrThrow({
      where: {
        tenant_id: tenant.tenantId,
        source_system: sourceSystem,
        external_id: 'BG-CUST-A',
        entity_type: 'CUSTOMER',
      },
    });
    const vehicle = await tenantPrisma().externalIdMapping.findFirstOrThrow({
      where: {
        tenant_id: tenant.tenantId,
        source_system: sourceSystem,
        external_id: 'BG-VEH-1',
        entity_type: 'VEHICLE',
      },
    });

    const partyMapping = {
      external_id: 'external_id',
      vehicle_external_id: 'vehicle_external_id',
      customer_external_id: 'customer_external_id',
      role: 'role',
      valid_from: 'valid_from',
      valid_to: 'valid_to',
      notes: 'notes',
    };
    const partyHeaders = [
      'external_id',
      'vehicle_external_id',
      'customer_external_id',
      'role',
      'valid_from',
      'valid_to',
      'notes',
    ];
    const partyCsv = Buffer.from(
      serializeCsv(
        partyHeaders,
        [
          ['BG-P-1', 'BG-VEH-1', 'BG-CUST-B', 'DRIVER', '2020-01-01', '', ''],
          ['BG-P-2', 'BG-VEH-1', 'BG-CUST-A', 'DRIVER', '2021-01-01', '', ''],
          ['BG-P-3', 'BG-VEH-1', 'BG-CUST-A', 'OWNER', '2024-01-01', '', ''],
        ],
        ',',
      ),
      'utf8',
    );
    const createResponse = await request(app.getHttpServer())
      .post('/api/imports')
      .set('Authorization', `Bearer ${token}`)
      .field('entityType', 'VEHICLE_PARTY')
      .field('sourceSystem', sourceSystem)
      .field('mapping', JSON.stringify(partyMapping))
      .attach('file', partyCsv, 'bg-party-apply-conflict.csv')
      .expect(201);
    const jobId = createResponse.body.id as string;

    const dryRunDone = await runDryRunUntilDone(jobId);
    expect(dryRunDone?.status).toBe(ImportJobStatus.DRY_RUN_DONE);
    const dryRows = await tenantPrisma().importJobRow.findMany({
      where: { import_job_id: jobId },
      orderBy: { row_no: 'asc' },
    });
    expect(dryRows.every((row) => row.action === ImportRowAction.CREATE)).toBe(
      true,
    );

    await tenantPrisma().vehicleParty.create({
      data: {
        tenant_id: tenant.tenantId,
        vehicle_id: vehicle.entity_id,
        customer_id: customerA.entity_id,
        role: 'OWNER',
        valid_from: new Date('2023-06-01'),
      },
    });

    await request(app.getHttpServer())
      .post(`/api/imports/${jobId}/apply`)
      .set('Authorization', `Bearer ${token}`)
      .expect(202);

    const deadline = Date.now() + 90_000;
    let job = await tenantPrisma().importJob.findFirst({
      where: { id: jobId },
    });
    while (Date.now() < deadline && job?.status !== ImportJobStatus.APPLIED) {
      await deliverWorker(jobId, 'apply').expect(204);
      job = await tenantPrisma().importJob.findFirst({ where: { id: jobId } });
    }
    expect(job?.status).toBe(ImportJobStatus.APPLIED);
    const totals = job?.totals_json as ImportJobTotals;
    expect(totals.create).toBe(2);
    expect(totals.error).toBe(1);
    const overlapRow = await tenantPrisma().importJobRow.findFirst({
      where: { import_job_id: jobId, row_no: 3 },
    });
    expect(overlapRow?.action).toBe(ImportRowAction.ERROR);
    expect(JSON.stringify(overlapRow?.errors_json)).toContain(
      'VEHICLE_PARTY_OVERLAP',
    );
    const groups = await tenantPrisma().importJobRow.groupBy({
      by: ['action'],
      where: { tenant_id: tenant.tenantId, import_job_id: jobId },
      _count: { _all: true },
    });
    const grouped = { create: 0, update: 0, skip: 0, error: 0 };
    for (const group of groups) {
      if (group.action === ImportRowAction.CREATE)
        grouped.create = group._count._all;
      if (group.action === ImportRowAction.UPDATE)
        grouped.update = group._count._all;
      if (group.action === ImportRowAction.SKIP)
        grouped.skip = group._count._all;
      if (group.action === ImportRowAction.ERROR)
        grouped.error = group._count._all;
    }
    expect(totals.create).toBe(grouped.create);
    expect(totals.update).toBe(grouped.update);
    expect(totals.skip).toBe(grouped.skip);
    expect(totals.error).toBe(grouped.error);
  });

  it('asks about "1.200" under a padded price header and plans 1200 after the choice (AUT-3475)', async () => {
    const csv = Buffer.from(
      'external_id;code;name;Stundensatz \nPG-3475;A3475;Standard;1.200\n',
    );
    const upload = (options: Record<string, unknown>) =>
      request(app.getHttpServer())
        .post('/api/imports')
        .set('Authorization', `Bearer ${token}`)
        .field('entityType', 'LABOR_PRICE_GROUP')
        .field('sourceSystem', 'legacy-dms')
        .field(
          'mapping',
          JSON.stringify({
            external_id: 'external_id',
            code: 'code',
            name: 'name',
            hourly_rate: 'Stundensatz',
          }),
        )
        .field('options', JSON.stringify(options))
        .attach('file', csv, 'price-groups.csv');

    const blocked = await upload({}).expect(422);
    expect(blocked.body.code).toBe('IMPORT_AMBIGUOUS_NUMBER_FORMAT');

    const created = await upload({
      ambiguous_number_reading: 'thousands',
    }).expect(201);
    const jobId = created.body.id as string;
    const job = await runDryRunUntilDone(jobId);
    expect(job?.status).toBe(ImportJobStatus.DRY_RUN_DONE);

    const row = await tenantPrisma().importJobRow.findFirstOrThrow({
      where: { import_job_id: jobId },
    });
    expect(row.normalized_json).toMatchObject({ hourly_rate: 1200 });
  });

  it('matches final totals to the dry-run row list', async () => {
    const jobId = await uploadBackgroundJob([
      ['TOT-1', 'PRIVATE', 'S', 'One', 'tot1@example.com', '', '', 'AT'],
      ['TOT-2', 'PRIVATE', 'S', 'Two', 'tot2@example.com', '', '', 'AT'],
      ['TOT-3', 'PRIVATE', 'S', 'Three', 'tot3@example.com', '', '', 'AT'],
    ]);

    const job = await runDryRunUntilDone(jobId);
    expect(job?.status).toBe(ImportJobStatus.DRY_RUN_DONE);

    const rows = await tenantPrisma().importJobRow.findMany({
      where: { import_job_id: jobId },
    });
    const totals = job?.totals_json as ImportJobTotals;
    const counted = {
      create: rows.filter((r) => r.action === ImportRowAction.CREATE).length,
      update: rows.filter((r) => r.action === ImportRowAction.UPDATE).length,
      skip: rows.filter((r) => r.action === ImportRowAction.SKIP).length,
      error: rows.filter((r) => r.action === ImportRowAction.ERROR).length,
    };
    expect(totals.rows).toBe(rows.length);
    expect(totals.create).toBe(counted.create);
    expect(totals.update).toBe(counted.update);
    expect(totals.skip).toBe(counted.skip);
    expect(totals.error).toBe(counted.error);
  });
});

type ImportJobTotals = {
  rows: number;
  create: number;
  update: number;
  skip: number;
  error: number;
};
