import type { INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { ImportJobStatus, type ImportEntityType } from '@prisma/client';
import request from 'supertest';
import { serializeCsv } from '../../src/import/csv-parse.util.js';
import { ImportCloudTasksService } from '../../src/import/import-cloud-tasks.service.js';
import { signImportTaskPayload } from '../../src/import/import-task.payload.js';
import type { ImportJobOptions } from '../../src/import/import.types.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { isSchedulerEnabled } from '../../src/scheduler/scheduler-enabled.js';
import { createTenantAwarePrisma } from '../tenant-test-utils.js';
import { teardownTestApp } from '../test-lifecycle.js';
import { createE2eApp } from './e2e-suite.js';

const WORKER_SECRET = 'background-import-e2e-secret';
const ENV = {
  CLOUD_TASKS_WORKER_SECRET: WORKER_SECRET,
  IMPORT_SYNC_MAX_FILE_BYTES: '1',
  IMPORT_UPLOAD_STORAGE: 'local',
  CLOUD_TASKS_TARGET_BASE_URL: 'http://127.0.0.1:3000/api/',
  IMPORT_WORKER_BATCH_SIZE: '2',
};

const MAX_WORKER_CALLS = 1_000;

const DONE = {
  dry_run: ImportJobStatus.DRY_RUN_DONE,
  apply: ImportJobStatus.APPLIED,
};

type Tenant = { tenantId: string };

/** App in which every import runs in the background, in batches of two rows that the test drives itself. */
export function setupBackgroundImportSuite() {
  let app: INestApplication;
  let prisma: PrismaService;
  const before = new Map<string, string | undefined>();

  beforeAll(async () => {
    Object.keys(ENV).forEach((key) => before.set(key, process.env[key]));
    Object.assign(process.env, ENV);
    app = await createE2eApp((builder) =>
      builder.overrideProvider(ImportCloudTasksService).useValue({
        isEnabled: () => true,
        enqueueImportWorker: () => Promise.resolve(),
      }),
    );
    if (isSchedulerEnabled()) {
      app.get(SchedulerRegistry).deleteCronJob('import-job-worker-recovery');
    }
    prisma = app.get(PrismaService);
  });

  /** Register it after the clean-up of the test, because it closes the database. */
  async function close() {
    before.forEach((value, key) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
    await teardownTestApp(app, prisma);
  }

  /** One worker call; answers with the status the job has then. */
  async function workOnce(
    tenantId: string,
    jobId: string,
    phase: 'dry_run' | 'apply',
  ): Promise<ImportJobStatus> {
    await request(app.getHttpServer())
      .post(`/api/imports/${jobId}/worker`)
      .set('x-cloud-tasks-secret', WORKER_SECRET)
      .send(signImportTaskPayload({ tenantId, jobId, phase }, WORKER_SECRET))
      .expect(204);
    const job = await createTenantAwarePrisma(
      prisma,
      tenantId,
    ).importJob.findFirstOrThrow({ where: { id: jobId } });
    return job.status;
  }

  async function runWorker(
    { tenantId }: Tenant,
    jobId: string,
    phase: keyof typeof DONE,
  ) {
    for (let attempt = 0; attempt < MAX_WORKER_CALLS; attempt++) {
      if ((await workOnce(tenantId, jobId, phase)) === DONE[phase]) return;
    }
    throw new Error(`Import job did not reach ${DONE[phase]}`);
  }

  async function dryRun(
    tenant: Tenant,
    token: string,
    file: {
      entityType: ImportEntityType;
      sourceSystem: string;
      headers: string[];
      rows: string[][];
      options?: ImportJobOptions;
    },
  ): Promise<string> {
    const mapping = Object.fromEntries(file.headers.map((h) => [h, h]));
    const body = serializeCsv(file.headers, file.rows, ';');
    const response = await request(app.getHttpServer())
      .post('/api/imports')
      .set('Authorization', `Bearer ${token}`)
      .field('entityType', file.entityType)
      .field('sourceSystem', file.sourceSystem)
      .field('mapping', JSON.stringify(mapping))
      .field('options', JSON.stringify(file.options ?? {}))
      .attach('file', Buffer.from(body, 'utf8'), 'synthetic-import.csv')
      .expect(201);
    const jobId = response.body.id as string;
    await runWorker(tenant, jobId, 'dry_run');
    return jobId;
  }

  async function apply(tenant: Tenant, token: string, jobId: string) {
    await request(app.getHttpServer())
      .post(`/api/imports/${jobId}/apply`)
      .set('Authorization', `Bearer ${token}`)
      .expect(202);
    await runWorker(tenant, jobId, 'apply');
  }

  return {
    get app() {
      return app;
    },
    get prisma() {
      return prisma;
    },
    close,
    dryRun,
    apply,
  };
}
