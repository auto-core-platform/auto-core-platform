import { INestApplication, Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  ImportEntityType,
  ImportJobStatus,
  ImportRowAction,
  Prisma,
  PrismaClient,
} from '@prisma/client';
import { Readable } from 'node:stream';
import { AppModule } from '../src/app.module.js';
import { RequestContextService } from '../src/common/services/request-context.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { serializeCsv, type ParsedCsv } from '../src/import/csv-parse.util.js';
import { runBackgroundDryRunReconcileChunk } from '../src/import/import-background-dry-run.reconcile.js';
import { ImportApplyRetryExhaustedError } from '../src/import/import-apply.errors.js';
import type { ImportFileStorageService } from '../src/import/import-file.storage.js';
import { handleImportWorkerAttemptFailure } from '../src/import/import-worker-attempt-failure.handler.js';
import { IMPORT_WORKER_CHUNK_TIME_BUDGET_MS } from '../src/import/import-worker-handoff.constants.js';
import type {
  ImportDryRunInput,
  ImportTypeHandler,
} from '../src/import/import-type-handler.js';
import {
  ImportJobStore,
  markImportRowFailed,
} from '../src/import/import-job.store.js';
import type { ImportJobOptionsWithWorker } from '../src/import/import-job.worker-state.js';
import { orderVehiclePartyApplyRows } from '../src/import/vehicle-party-import.apply-order.js';
import { toImportApplyRow } from '../src/import/import-job.store.js';
import { IMPORT_RECONCILE_GROUP_MAX_ROWS } from '../src/import/import-dry-run-group-limit.js';
import type { DryRunRowResult } from '../src/import/import.types.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { fillImportJobApplySequences } from '../src/import/import-apply-sequence-fill.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('import apply_seq fill (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'import-apply-seq');
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  it('fills row_no and updates_first apply_seq in the database', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const store = new ImportJobStore(prisma);
    const dryRunRows = [
      {
        row_no: 1,
        external_id: 'a',
        action: ImportRowAction.CREATE,
        entity_id: null,
        errors: [],
        warnings: [],
        normalized: { external_id: 'a' },
      },
      {
        row_no: 2,
        external_id: 'b',
        action: ImportRowAction.UPDATE,
        entity_id: 'x',
        errors: [],
        warnings: [],
        normalized: { external_id: 'b' },
      },
      {
        row_no: 3,
        external_id: 'c',
        action: ImportRowAction.UPDATE,
        entity_id: 'y',
        errors: [],
        warnings: [],
        normalized: { external_id: 'c' },
      },
    ];
    const actor = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
      select: { id: true },
    });
    const job = await runWithTenantContext(
      tenant.tenantId,
      async () =>
        store.createDryRunJob({
          tenantId: tenant.tenantId,
          entityType: ImportEntityType.VEHICLE_PARTY,
          sourceSystem: 'legacy',
          fileSha256: 'sha',
          mapping: {},
          options: {},
          totals: { rows: 3, create: 1, update: 2, skip: 0, error: 0 },
          actorUserId: actor.id,
          rows: dryRunRows,
        }),
      { userId: actor.id },
    );
    await runWithTenantContext(
      tenant.tenantId,
      async () =>
        store.lockForBackgroundApply(
          tenant.tenantId,
          job.id,
          {},
          { rows: 3, create: 0, update: 0, skip: 0, error: 0 },
          'updates_first',
        ),
      { userId: actor.id },
    );
    const loaded = await tenantPrisma.importJobRow.findMany({
      where: { import_job_id: job.id },
      orderBy: { row_no: 'asc' },
    });
    const applyRows = loaded.map(toImportApplyRow);
    const expectedOrder = orderVehiclePartyApplyRows(applyRows).map(
      (row) => row.row_no,
    );
    const seqOrder = [...applyRows]
      .sort((a, b) => (a.apply_seq ?? 0) - (b.apply_seq ?? 0))
      .map((row) => row.row_no);
    expect(seqOrder).toEqual(expectedOrder);
    const refreshed = await tenantPrisma.importJob.findFirst({
      where: { id: job.id },
    });
    expect(refreshed?.status).toBe(ImportJobStatus.APPLYING);
    expect(applyRows.every((row) => row.apply_seq != null)).toBe(true);
  });

  function makeCustomerRow(rowNo: number): DryRunRowResult {
    return {
      row_no: rowNo,
      external_id: `ext-${rowNo}`,
      action: ImportRowAction.CREATE,
      entity_id: null,
      errors: [],
      warnings: [],
      normalized: { external_id: `ext-${rowNo}` },
    };
  }

  async function createSeqJob(rows: DryRunRowResult[], totalRows: number) {
    const store = new ImportJobStore(prisma);
    const actor = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
      select: { id: true },
    });
    const job = await runWithTenantContext(
      tenant.tenantId,
      async () =>
        store.createDryRunJob({
          tenantId: tenant.tenantId,
          entityType: ImportEntityType.VEHICLE_PARTY,
          sourceSystem: 'legacy',
          fileSha256: 'sha-large',
          mapping: {},
          options: {},
          totals: {
            rows: totalRows,
            create: totalRows,
            update: 0,
            skip: 0,
            error: 0,
          },
          actorUserId: actor.id,
          rows,
        }),
      { userId: actor.id },
    );
    const lockForApply = (
      orderKey: 'row_no' | 'updates_first',
      options: ImportJobOptionsWithWorker = {},
    ) =>
      runWithTenantContext(
        tenant.tenantId,
        async () =>
          store.lockForBackgroundApply(
            tenant.tenantId,
            job.id,
            options,
            { rows: totalRows, create: 0, update: 0, skip: 0, error: 0 },
            orderKey,
          ),
        { userId: actor.id },
      );
    return { jobId: job.id, lockForApply };
  }

  /**
   * Stops a stalled fill on the server. A jest timeout would leave the UPDATE running and
   * holding its locks, so the test (and its retry) could not fail cleanly.
   */
  // `async`: a Prisma query runs only once something calls `then` on it.
  const cancelSequenceFill = async () =>
    await prisma.$executeRawUnsafe(
      `SELECT pg_cancel_backend(pid) FROM pg_stat_activity
       WHERE datname = current_database() AND pid <> pg_backend_pid() AND query LIKE $1`,
      '%SET apply_seq = %',
    );

  it.each(['row_no', 'updates_first'] as const)(
    'starts apply (%s) within seconds on a fresh 100,000-row job without statistics',
    async (orderKey) => {
      const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
      const rowCount = 100_000;
      // Statistics exist only for older jobs, so the planner expects one row for the new job.
      await createSeqJob([makeCustomerRow(1)], 1);
      await prisma.$executeRawUnsafe(
        'ALTER TABLE import_job_rows SET (autovacuum_enabled = false)',
      );
      let largeJobId: string | undefined;
      try {
        await prisma.$executeRawUnsafe('ANALYZE import_job_rows');
        const { jobId, lockForApply } = await createSeqJob([], rowCount);
        largeJobId = jobId;
        // Even row numbers: apply_seq must be contiguous even when row_no is not.
        await prisma.$executeRawUnsafe(
          `INSERT INTO import_job_rows (tenant_id, import_job_id, row_no, action)
           SELECT $1, $2, g * 2,
             (CASE WHEN g % 3 = 0 THEN 'UPDATE' ELSE 'CREATE' END)::"ImportRowAction"
           FROM generate_series(1, $3::int) g`,
          tenant.tenantId,
          jobId,
          rowCount,
        );

        const watchdog = setTimeout(() => void cancelSequenceFill(), 20_000);
        try {
          await lockForApply(orderKey);
        } finally {
          clearTimeout(watchdog);
        }

        const rows = await tenantPrisma.importJobRow.findMany({
          where: { import_job_id: jobId },
          orderBy: { apply_seq: 'asc' },
          select: { row_no: true, apply_seq: true, action: true },
        });
        const updatesRank = (action: ImportRowAction) =>
          orderKey === 'updates_first' && action === ImportRowAction.UPDATE
            ? 0
            : 1;
        const expected = [...rows].sort(
          (a, b) =>
            updatesRank(a.action) - updatesRank(b.action) ||
            a.row_no - b.row_no,
        );
        expect(rows).toHaveLength(rowCount);
        expect(
          rows.every(
            (row, index) =>
              row.apply_seq === index + 1 &&
              row.row_no === expected[index].row_no,
          ),
        ).toBe(true);
      } finally {
        // Also on failure: leftover rows change the statistics and a retry would pass.
        if (largeJobId) {
          await tenantPrisma.importJobRow.deleteMany({
            where: { import_job_id: largeJobId },
          });
        }
        await prisma.$executeRawUnsafe(
          'ALTER TABLE import_job_rows RESET (autovacuum_enabled)',
        );
      }
    },
    180_000,
  );

  it('keeps the job in DRY_RUN_DONE when the sequence fill fails', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const { jobId, lockForApply } = await createSeqJob(
      [makeCustomerRow(1), makeCustomerRow(2)],
      2,
    );
    // Row 2 already holds apply_seq 1, so assigning 1 to row 1 violates the unique key.
    await tenantPrisma.importJobRow.updateMany({
      where: { import_job_id: jobId, row_no: 2 },
      data: { apply_seq: 1 },
    });
    await expect(lockForApply('row_no')).rejects.toThrow();
    const job = await tenantPrisma.importJob.findFirst({
      where: { id: jobId },
    });
    expect(job?.status).toBe(ImportJobStatus.DRY_RUN_DONE);
  });

  it('resumes a failed updates_first job whose UPDATE row became an ERROR row', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const store = new ImportJobStore(prisma);
    const updateRow = (rowNo: number): DryRunRowResult => ({
      ...makeCustomerRow(rowNo),
      action: ImportRowAction.UPDATE,
      entity_id: `entity-${rowNo}`,
    });
    const { jobId, lockForApply } = await createSeqJob(
      [makeCustomerRow(1), updateRow(2), updateRow(3)],
      3,
    );
    await lockForApply('updates_first');
    // Row 2 (apply_seq 1) fails with a business error, then the job itself fails.
    await runWithTenantContext(tenant.tenantId, async () => {
      await markImportRowFailed(prisma, tenant.tenantId, jobId, 2, {
        code: 'BUSINESS_ERROR',
        message: 'refused',
      });
      await store.markFailedIfApplying(tenant.tenantId, jobId);
    });

    const lock = await lockForApply('updates_first', {
      worker: {
        phase: 'apply',
        lease_token: 'lease-before-failure',
        lease_until: new Date(0).toISOString(),
        processed_rows: 1,
        last_committed_apply_seq: 1,
        started_at: new Date().toISOString(),
      },
    });

    expect(lock.count).toBe(1);
    const job = await tenantPrisma.importJob.findFirst({
      where: { id: jobId },
    });
    expect(job?.status).toBe(ImportJobStatus.APPLYING);
    const cursor = (job?.options_json as ImportJobOptionsWithWorker).worker
      ?.last_committed_apply_seq;
    expect(cursor).toBe(1);
    const rows = await tenantPrisma.importJobRow.findMany({
      where: { import_job_id: jobId },
      orderBy: { apply_seq: 'asc' },
      select: { row_no: true, apply_seq: true },
    });
    expect(rows).toEqual([
      { row_no: 2, apply_seq: 1 },
      { row_no: 3, apply_seq: 2 },
      { row_no: 1, apply_seq: 3 },
    ]);
  });

  it('fills apply_seq for a FAILED job that never got a sequence', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const { jobId, lockForApply } = await createSeqJob(
      [makeCustomerRow(1), makeCustomerRow(2)],
      2,
    );
    await tenantPrisma.importJob.updateMany({
      where: { id: jobId },
      data: { status: ImportJobStatus.FAILED },
    });

    await lockForApply('updates_first');

    const rows = await tenantPrisma.importJobRow.findMany({
      where: { import_job_id: jobId },
      orderBy: { row_no: 'asc' },
      select: { apply_seq: true },
    });
    expect(rows).toEqual([{ apply_seq: 1 }, { apply_seq: 2 }]);
  });

  it.each(['row_no', 'updates_first'] as const)(
    'does not fill apply_seq (%s) for another tenant',
    async (orderKey) => {
      const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
      const { jobId } = await createSeqJob([makeCustomerRow(1)], 1);
      await prisma.client.$transaction((tx) =>
        fillImportJobApplySequences(tx, 'other-tenant', jobId, orderKey),
      );
      const rows = await tenantPrisma.importJobRow.findMany({
        where: { import_job_id: jobId },
        select: { apply_seq: true },
      });
      expect(rows).toEqual([{ apply_seq: null }]);
    },
  );

  it('persists one reconcile unit within transaction timeouts', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const store = new ImportJobStore(prisma);
    const actor = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
      select: { id: true },
    });
    const rowCount = IMPORT_RECONCILE_GROUP_MAX_ROWS;
    const rows = Array.from({ length: rowCount }, (_, index) =>
      makeCustomerRow(index + 1),
    );
    const job = await runWithTenantContext(
      tenant.tenantId,
      async () =>
        store.createDryRunJob({
          tenantId: tenant.tenantId,
          entityType: ImportEntityType.CUSTOMER,
          sourceSystem: 'legacy',
          fileSha256: 'sha-reconcile',
          mapping: {},
          options: {},
          totals: {
            rows: rowCount,
            create: rowCount,
            update: 0,
            skip: 0,
            error: 0,
          },
          actorUserId: actor.id,
          rows,
        }),
      { userId: actor.id },
    );
    const leaseToken = 'lease-reconcile-e2e';
    await runWithTenantContext(
      tenant.tenantId,
      async () =>
        prisma.importJob.update({
          where: { id: job.id, tenant_id: tenant.tenantId },
          data: {
            status: ImportJobStatus.APPLYING,
            options_json: {
              worker: {
                phase: 'dry_run',
                lease_token: leaseToken,
                lease_until: new Date(Date.now() + 60_000).toISOString(),
                processed_rows: rowCount,
                started_at: new Date().toISOString(),
                dry_run_reconcile_active: true,
                dry_run_reconcile_cursor: 0,
                dry_run_reconcile_units: [
                  {
                    context_from_row: 1,
                    context_to_row: rowCount,
                    replan_row_nos: rows.map((row) => row.row_no),
                  },
                ],
              },
            },
          },
        }),
      { userId: actor.id },
    );
    const replanned = rows.map((row) => ({
      ...row,
      action: ImportRowAction.UPDATE,
      entity_id: 'entity-1',
    }));
    const started = performance.now();
    const persisted = await runWithTenantContext(
      tenant.tenantId,
      async () =>
        store.persistDryRunReconcileChunk(
          tenant.tenantId,
          job.id,
          replanned,
          { dry_run_reconcile_cursor: 1 },
          (await store.findJob(tenant.tenantId, job.id))!
            .options_json as never,
          leaseToken,
        ),
      { userId: actor.id },
    );
    const elapsedMs = performance.now() - started;
    console.info(
      `reconcile unit persist elapsedMs=${Math.round(elapsedMs)}`,
    );
    expect(persisted).not.toBeNull();
    expect(elapsedMs).toBeLessThan(10_000);
    const updated = await tenantPrisma.importJobRow.findMany({
      where: { import_job_id: job.id },
      select: { action: true },
    });
    expect(updated.every((row) => row.action === ImportRowAction.UPDATE)).toBe(
      true,
    );
  });

  it('does not write a partial reconcile unit when the lease is lost', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const store = new ImportJobStore(prisma);
    const actor = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
      select: { id: true },
    });
    const rows = [makeCustomerRow(1), makeCustomerRow(2), makeCustomerRow(3)];
    const job = await runWithTenantContext(
      tenant.tenantId,
      async () =>
        store.createDryRunJob({
          tenantId: tenant.tenantId,
          entityType: ImportEntityType.CUSTOMER,
          sourceSystem: 'legacy',
          fileSha256: 'sha-lease',
          mapping: {},
          options: {},
          totals: { rows: 3, create: 3, update: 0, skip: 0, error: 0 },
          actorUserId: actor.id,
          rows,
        }),
      { userId: actor.id },
    );
    const leaseToken = 'lease-ok';
    await runWithTenantContext(
      tenant.tenantId,
      async () =>
        prisma.importJob.update({
          where: { id: job.id, tenant_id: tenant.tenantId },
          data: {
            status: ImportJobStatus.APPLYING,
            options_json: {
              worker: {
                phase: 'dry_run',
                lease_token: leaseToken,
                lease_until: new Date(Date.now() + 60_000).toISOString(),
                processed_rows: 3,
                started_at: new Date().toISOString(),
                dry_run_reconcile_active: true,
                dry_run_reconcile_cursor: 0,
                dry_run_reconcile_units: [
                  {
                    context_from_row: 1,
                    context_to_row: 2,
                    replan_row_nos: [1, 2],
                  },
                  {
                    context_from_row: 3,
                    context_to_row: 3,
                    replan_row_nos: [3],
                  },
                ],
              },
            },
          },
        }),
      { userId: actor.id },
    );
    await runWithTenantContext(
      tenant.tenantId,
      async () =>
        store.persistDryRunReconcileChunk(
          tenant.tenantId,
          job.id,
          [makeCustomerRow(1), makeCustomerRow(2)].map((row) => ({
            ...row,
            action: ImportRowAction.UPDATE,
          })),
          { dry_run_reconcile_cursor: 1 },
          (await store.findJob(tenant.tenantId, job.id))!
            .options_json as never,
          leaseToken,
        ),
      { userId: actor.id },
    );
    const lost = await runWithTenantContext(
      tenant.tenantId,
      async () =>
        store.persistDryRunReconcileChunk(
          tenant.tenantId,
          job.id,
          [makeCustomerRow(3)].map((row) => ({
            ...row,
            action: ImportRowAction.UPDATE,
          })),
          { dry_run_reconcile_cursor: 2 },
          (await store.findJob(tenant.tenantId, job.id))!
            .options_json as never,
          'wrong-lease',
        ),
      { userId: actor.id },
    );
    expect(lost).toBeNull();
    const persisted = await tenantPrisma.importJobRow.findMany({
      where: { import_job_id: job.id },
      orderBy: { row_no: 'asc' },
      select: { row_no: true, action: true },
    });
    expect(persisted.filter((row) => row.action === ImportRowAction.UPDATE)).toHaveLength(
      2,
    );
    expect(persisted.filter((row) => row.action === ImportRowAction.CREATE)).toHaveLength(
      1,
    );
  });

  it('marks retry_exhausted in Postgres and logs import.job.failed after P2028', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const store = new ImportJobStore(prisma);
    const actor = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
      select: { id: true },
    });
    const job = await runWithTenantContext(
      tenant.tenantId,
      async () =>
        store.createDryRunJob({
          tenantId: tenant.tenantId,
          entityType: ImportEntityType.CUSTOMER,
          sourceSystem: 'legacy',
          fileSha256: 'sha-p2028',
          mapping: {},
          options: {},
          totals: { rows: 1, create: 1, update: 0, skip: 0, error: 0 },
          actorUserId: actor.id,
          rows: [makeCustomerRow(1)],
        }),
      { userId: actor.id },
    );
    const leaseToken = 'lease-p2028';
    await runWithTenantContext(
      tenant.tenantId,
      async () =>
        prisma.importJob.update({
          where: { id: job.id, tenant_id: tenant.tenantId },
          data: {
            status: ImportJobStatus.APPLYING,
            options_json: {
              worker: {
                phase: 'dry_run',
                lease_token: leaseToken,
                lease_until: new Date(Date.now() + 60_000).toISOString(),
                processed_rows: 1,
                started_at: new Date().toISOString(),
                dry_run_reconcile_active: true,
                dry_run_reconcile_cursor: 0,
              },
            },
          },
        }),
      { userId: actor.id },
    );
    const p2028 = () =>
      new Prisma.PrismaClientKnownRequestError('transaction expired', {
        code: 'P2028',
        clientVersion: 'test',
      });
    const prismaClient = prisma.client;
    const boundTransaction = prismaClient.$transaction.bind(prismaClient);
    let transactionCalls = 0;
    const clientWithTransaction = prismaClient as PrismaClient & {
      $transaction: typeof prismaClient.$transaction;
    };
    clientWithTransaction.$transaction = (async (
      fn: (tx: Prisma.TransactionClient) => Promise<unknown>,
      options?: unknown,
    ) => {
      transactionCalls += 1;
      if (transactionCalls <= 2) {
        throw p2028();
      }
      return boundTransaction(fn, options as never);
    }) as typeof prismaClient.$transaction;
    const errorLog = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    let exhausted: unknown;
    await runWithTenantContext(
      tenant.tenantId,
      async () => {
        try {
          const options = (await store.findJob(tenant.tenantId, job.id))!
            .options_json as never;
          await store.persistDryRunReconcileChunk(
            tenant.tenantId,
            job.id,
            [
              {
                ...makeCustomerRow(1),
                action: ImportRowAction.UPDATE,
                entity_id: 'entity-1',
              },
            ],
            { dry_run_reconcile_cursor: 1 },
            options,
            leaseToken,
          );
        } catch (error) {
          exhausted = error;
        }
      },
      { userId: actor.id },
    );
    clientWithTransaction.$transaction = boundTransaction;
    expect(exhausted).toBeInstanceOf(ImportApplyRetryExhaustedError);
    expect(transactionCalls).toBe(3);
    const failed = await tenantPrisma.importJob.findFirst({
      where: { id: job.id },
    });
    expect(failed?.status).toBe(ImportJobStatus.FAILED);
    expect(
      (failed?.options_json as { apply_failure_reason?: string })
        .apply_failure_reason,
    ).toBe('retry_exhausted');
    await runWithTenantContext(
      tenant.tenantId,
      async () =>
        handleImportWorkerAttemptFailure(
          {
            jobStore: store,
            logger: new Logger('import-p2028-e2e'),
            workerFlow: {} as never,
          },
          { tenantId: tenant.tenantId, jobId: job.id, phase: 'dry_run' },
          exhausted as ImportApplyRetryExhaustedError,
        ),
      { userId: actor.id },
    );
    expect(errorLog).toHaveBeenCalledWith(
      `import.job.failed jobId=${job.id} phase=dry_run attempt=0 reason=retry_exhausted cause=ImportApplyRetryExhaustedError`,
    );
    errorLog.mockRestore();
  });

  it('resumes reconcile after a mid-chunk budget stop via the real budget loop', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const store = new ImportJobStore(prisma);
    const actor = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
      select: { id: true },
    });
    const rows = [
      makeCustomerRow(1),
      makeCustomerRow(2),
      makeCustomerRow(3),
      makeCustomerRow(4),
    ];
    const job = await runWithTenantContext(
      tenant.tenantId,
      async () =>
        store.createDryRunJob({
          tenantId: tenant.tenantId,
          entityType: ImportEntityType.CUSTOMER,
          sourceSystem: 'legacy',
          fileSha256: 'sha-resume',
          mapping: { external_id: 'external_id' },
          options: {},
          totals: { rows: 4, create: 4, update: 0, skip: 0, error: 0 },
          actorUserId: actor.id,
          rows,
        }),
      { userId: actor.id },
    );
    const mapping = { external_id: 'external_id' };
    const leaseToken = 'lease-resume';
    const units = [
      { context_from_row: 1, context_to_row: 2, replan_row_nos: [1, 2] },
      { context_from_row: 3, context_to_row: 4, replan_row_nos: [3, 4] },
    ];
    const upload = { object_key: 'test/resume.csv', bucket: 'test-bucket' };
    await runWithTenantContext(
      tenant.tenantId,
      async () =>
        prisma.importJob.update({
          where: { id: job.id, tenant_id: tenant.tenantId },
          data: {
            status: ImportJobStatus.APPLYING,
            mapping_json: mapping,
            options_json: {
              worker: {
                phase: 'dry_run',
                lease_token: leaseToken,
                lease_until: new Date(Date.now() + 60_000).toISOString(),
                processed_rows: 4,
                started_at: new Date().toISOString(),
                dry_run_reconcile_active: true,
                dry_run_reconcile_cursor: 0,
                dry_run_reconcile_units: units,
              },
              upload,
            },
          },
        }),
      { userId: actor.id },
    );
    const csvBody = serializeCsv(
      ['external_id'],
      [['ext-1'], ['ext-2'], ['ext-3'], ['ext-4']],
    );
    const fileStorage = {
      readByteRange: async (_ref: unknown, start: number, end: number) => {
        const buf = Buffer.from(csvBody, 'utf8');
        if (start >= buf.length) {
          throw Object.assign(new Error('range not satisfiable'), { status: 416 });
        }
        return buf.subarray(start, Math.min(buf.length, end + 1));
      },
    } as unknown as ImportFileStorageService;
    const handlerStub = {
      entityType: ImportEntityType.CUSTOMER,
      planDryRun: async (input: ImportDryRunInput, parsed: ParsedCsv) =>
        parsed.rows.map((row: string[], index: number) => {
          const rowNo = (input.planBudget?.rowNoOffset ?? 1) + index;
          const externalId = row[0] ?? `ext-${rowNo}`;
          const unitFlag =
            rowNo <= 2 ? 'RECONCILE_UNIT_A' : 'RECONCILE_UNIT_B';
          return {
            row_no: rowNo,
            external_id: externalId,
            action: ImportRowAction.UPDATE,
            entity_id: `entity-${rowNo}`,
            errors: [],
            warnings: [{ code: unitFlag, message: unitFlag }],
            normalized: { external_id: externalId },
          };
        }),
    };
    const handler = handlerStub as unknown as ImportTypeHandler;
    const requestContext = app.get(RequestContextService);
    const workerFlow = {
      jobStore: store,
      cloudTasks: {
        isEnabled: () => false,
        enqueueImportWorker: async () => {},
      },
      targetBaseUrl: undefined,
      runInline: async () => {},
    };
    let clockReads = 0;
    const chunkStartMs = 5_000_000;
    const budgetStopClock = () => {
      clockReads += 1;
      if (clockReads <= 2) {
        return chunkStartMs;
      }
      return chunkStartMs + IMPORT_WORKER_CHUNK_TIME_BUDGET_MS;
    };
    const runChunk = async (readNow: () => number) => {
      const loaded = await runWithTenantContext(
        tenant.tenantId,
        async () => store.findJob(tenant.tenantId, job.id),
        { userId: actor.id },
      );
      await requestContext.runAsWorker(
        tenant.tenantId,
        async () =>
          await runBackgroundDryRunReconcileChunk({
            jobStore: store,
            prisma,
            fileStorage,
            tenantId: tenant.tenantId,
            jobId: job.id,
            handler,
            options: loaded!.options_json as never,
            job: {
              source_system: loaded!.source_system,
              file_sha256: loaded!.file_sha256,
              mapping_json: mapping,
              totals_json: loaded!.totals_json,
            },
            flow: workerFlow,
            completeDryRun: async () => {},
            nowMs: readNow,
          }),
        { workerId: 'reconcile-budget-e2e' },
      );
    };
    await runChunk(budgetStopClock);
    const afterFirst = await tenantPrisma.importJob.findFirst({
      where: { id: job.id },
    });
    expect(
      (afterFirst!.options_json as { worker?: { dry_run_reconcile_cursor?: number } })
        .worker?.dry_run_reconcile_cursor,
    ).toBe(1);
    const rowsAfterFirst = await tenantPrisma.importJobRow.findMany({
      where: { import_job_id: job.id },
      orderBy: { row_no: 'asc' },
      select: {
        row_no: true,
        action: true,
        entity_id: true,
        warnings_json: true,
      },
    });
    expect(rowsAfterFirst.filter((row) => row.action === ImportRowAction.UPDATE)).toHaveLength(2);
    expect(rowsAfterFirst.filter((row) => row.action === ImportRowAction.CREATE)).toHaveLength(2);
    for (const row of rowsAfterFirst.filter((row) => row.row_no <= 2)) {
      expect(row.warnings_json).toEqual([
        { code: 'RECONCILE_UNIT_A', message: 'RECONCILE_UNIT_A' },
      ]);
    }
    clockReads = 0;
    await runChunk(() => chunkStartMs);
    const rowsFinal = await tenantPrisma.importJobRow.findMany({
      where: { import_job_id: job.id },
      orderBy: { row_no: 'asc' },
      select: {
        row_no: true,
        action: true,
        entity_id: true,
        warnings_json: true,
      },
    });
    expect(rowsFinal.every((row) => row.action === ImportRowAction.UPDATE)).toBe(true);
    expect(rowsFinal.map((row) => row.entity_id)).toEqual([
      'entity-1',
      'entity-2',
      'entity-3',
      'entity-4',
    ]);
    expect(rowsFinal[0].entity_id).toBe(rowsAfterFirst[0].entity_id);
    expect(rowsFinal[1].entity_id).toBe(rowsAfterFirst[1].entity_id);
    for (const row of rowsFinal.filter((row) => row.row_no >= 3)) {
      expect(row.warnings_json).toEqual([
        { code: 'RECONCILE_UNIT_B', message: 'RECONCILE_UNIT_B' },
      ]);
    }
    const finished = await tenantPrisma.importJob.findFirst({
      where: { id: job.id },
    });
    expect(finished?.status).toBe(ImportJobStatus.DRY_RUN_DONE);
  });
});
