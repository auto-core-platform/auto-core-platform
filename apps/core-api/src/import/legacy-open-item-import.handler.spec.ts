import { describe, expect, it, vi } from 'vitest';
import { ImportJobStatus, ImportRowAction, Prisma } from '@prisma/client';
import { ImportWorkerOrchestration } from './import-worker-orchestration.js';
import { LegacyOpenItemImportHandler } from './legacy-open-item-import.handler.js';

function build(
  fileRow: { balance_as_of: string; legal_entity_id: string } | null,
  currentRuns: { legal_entity_id: string; day: string }[],
  errorRows: { row_no: number; entity_id: null; errors_json: unknown }[] = [],
  replacement: { rows?: unknown[]; documents?: unknown[] } = {},
) {
  const rowFind = vi
    .fn()
    .mockResolvedValue(fileRow ? { normalized_json: fileRow } : null);
  const runFind = vi.fn().mockResolvedValue(
    currentRuns.map((run) => ({
      legal_entity_id: run.legal_entity_id,
      manifest_json: { open_items_as_of: run.day },
    })),
  );
  const prisma = {
    importJobRow: {
      findFirst: rowFind,
      // The error-row check asks for one action, the comparison for a set of them.
      findMany: vi.fn(({ where }: { where: { action: unknown } }) =>
        Promise.resolve(
          where.action === ImportRowAction.ERROR
            ? errorRows
            : (replacement.rows ?? []),
        ),
      ),
    },
    legacyDocument: {
      findMany: vi.fn().mockResolvedValue(replacement.documents ?? []),
    },
    importJob: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ id: 'job-1', source_system: 'synthetic' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    migrationRun: { findMany: runFind },
  };
  const handler = new LegacyOpenItemImportHandler(
    prisma as never,
    {} as never,
    {} as never,
    { emitEntityUpdated: vi.fn() },
  );
  return { handler, rowFind, runFind, prisma };
}

const job = { id: 'job-1', source_system: 'synthetic', options_json: {} };
const OLD = { balance_as_of: '2026-07-22', legal_entity_id: 'le-1' };
const NEWER_FILE = { ...OLD, balance_as_of: '2026-12-19' };
const NEWER = [{ legal_entity_id: 'le-1', day: '2026-12-18' }];

describe('LegacyOpenItemImportHandler.prepareApply', () => {
  it('requires a confirmation when the snapshot that is current now is newer than the file', async () => {
    const { handler, rowFind, runFind } = build(OLD, NEWER);
    await expect(
      handler.prepareApply({ tenantId: 't1', job, effectiveOptions: {} }),
    ).rejects.toMatchObject({
      response: { code: 'IMPORT_OLDER_SNAPSHOT_REQUIRES_CONFIRMATION' },
    });
    expect(rowFind).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 't1',
          import_job_id: 'job-1',
          action: ImportRowAction.CREATE,
        }),
      }),
    );
    expect(runFind).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 't1' }),
      }),
    );
  });

  it('applies the older file once it is confirmed, without looking at the current snapshot', async () => {
    const { handler, runFind } = build(OLD, NEWER);
    await expect(
      handler.prepareApply({
        tenantId: 't1',
        job,
        effectiveOptions: { accept_older_snapshot: true },
      }),
    ).resolves.toEqual({ vendor: null });
    expect(runFind).not.toHaveBeenCalled();
  });

  it.each([
    ['a newer file', { ...OLD, balance_as_of: '2026-12-19' }, NEWER],
    ['the same day', { ...OLD, balance_as_of: '2026-12-18' }, NEWER],
    [
      'another legal entity',
      OLD,
      [{ legal_entity_id: 'le-2', day: '2026-12-18' }],
    ],
    ['no current snapshot', OLD, []],
  ])('applies without confirmation for %s', async (_name, file, runs) => {
    const { handler } = build(file, runs);
    await expect(
      handler.prepareApply({ tenantId: 't1', job, effectiveOptions: {} }),
    ).resolves.toEqual({ vendor: null });
  });
});

const businessError = (rowNo: number) => ({
  row_no: rowNo,
  entity_id: null,
  errors_json: [{ code: 'IMPORT_UNKNOWN_CUSTOMER' }],
});
const technicalError = (rowNo: number) => ({
  row_no: rowNo,
  entity_id: null,
  errors_json: [{ code: 'IMPORT_APPLY_FAILED' }],
});

describe('LegacyOpenItemImportHandler.prepareApply error rows', () => {
  it.each([
    ['one business error row', [businessError(1)]],
    [
      'business and technical error rows',
      [businessError(7), technicalError(8)],
    ],
  ])(
    'refuses a job with %s before it is locked, whatever batch is passed',
    async (_name, errorRows) => {
      const { handler, prisma, rowFind } = build(NEWER_FILE, [], errorRows);
      const attempt = handler.prepareApply({
        tenantId: 't1',
        job,
        effectiveOptions: {},
      });

      await expect(attempt).rejects.toMatchObject({
        response: { code: 'IMPORT_OPEN_ITEM_SNAPSHOT_HAS_ERRORS' },
      });
      expect(prisma.importJobRow.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 't1',
            import_job_id: 'job-1',
            action: ImportRowAction.ERROR,
          },
        }),
      );
      expect(rowFind).not.toHaveBeenCalled();
    },
  );

  it('lets a re-apply through when the only error rows are technical failures', async () => {
    const { handler } = build(NEWER_FILE, [], [technicalError(3)]);

    await expect(
      handler.prepareApply({ tenantId: 't1', job, effectiveOptions: {} }),
    ).resolves.toEqual({ vendor: null });
  });
});

const incomingRow = (externalId: string) => ({
  normalized_json: {
    external_id: externalId,
    legal_entity_id: 'le-1',
    doc_no: externalId,
    doc_date: '2026-01-01',
    due_date: null,
    customer_id: 'c-1',
    original_amount: '10.00',
    remaining_amount: '10.00',
    instalments: [],
  },
});

const currentDocument = (externalId: string, sourceSystem = 'synthetic') => ({
  source_system: sourceSystem,
  external_id: externalId,
  doc_no: externalId,
  doc_date: new Date('2026-01-01T00:00:00.000Z'),
  due_date: null,
  customer_id: 'c-1',
  gross_total: new Prisma.Decimal('10'),
  remaining_amount: new Prisma.Decimal('10'),
  payload_json: { instalments: [] },
});

describe('LegacyOpenItemImportHandler snapshot replacement', () => {
  const rows = [incomingRow('A')];
  const dropping = ['A', 'B', 'C'].map((id) => currentDocument(id));
  const totals = { rows: 1, create: 1, update: 0, skip: 0, error: 0 };

  it('refuses a large drop until it is confirmed, scoped to tenant and legal entity', async () => {
    const { handler, prisma } = build(NEWER_FILE, [], [], {
      rows,
      documents: dropping,
    });
    await expect(
      handler.prepareApply({ tenantId: 't1', job, effectiveOptions: {} }),
    ).rejects.toMatchObject({
      response: { code: 'IMPORT_SNAPSHOT_REPLACEMENT_REQUIRES_CONFIRMATION' },
    });
    expect(prisma.legacyDocument.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 't1',
          legal_entity_id: 'le-1',
          superseded_by_run_id: null,
        }),
      }),
    );
    await expect(
      handler.prepareApply({
        tenantId: 't1',
        job,
        effectiveOptions: { accept_snapshot_replacement: true },
      }),
    ).resolves.toEqual({ vendor: null });
  });

  it('refuses another source system even without a drop', async () => {
    const { handler } = build(NEWER_FILE, [], [], {
      rows,
      documents: [currentDocument('A', 'other-source')],
    });
    await expect(
      handler.prepareApply({ tenantId: 't1', job, effectiveOptions: {} }),
    ).rejects.toMatchObject({
      response: { code: 'IMPORT_SNAPSHOT_REPLACEMENT_REQUIRES_CONFIRMATION' },
    });
  });

  it('counts a technically failed row as part of the file', async () => {
    const half = ['A', 'B'].map((id) => currentDocument(id));
    const failed = {
      ...incomingRow('A'),
      ...technicalError(1),
      action: ImportRowAction.ERROR,
    };
    const { handler } = build(NEWER_FILE, [], [technicalError(1)], {
      rows: [failed],
      documents: half,
    });
    // Without the failed row both current items would drop out.
    await expect(
      handler.prepareApply({ tenantId: 't1', job, effectiveOptions: {} }),
    ).resolves.toEqual({ vendor: null });
  });

  it('compares once for a multi-batch apply, not again in the worker batches', async () => {
    const { handler, prisma } = build(NEWER_FILE, [], [], {
      rows,
      documents: [currentDocument('A')],
    });
    await handler.prepareApply({ tenantId: 't1', job, effectiveOptions: {} });
    const jobStore = {
      findJob: vi.fn().mockResolvedValue({
        ...job,
        entity_type: 'LEGACY_OPEN_ITEM',
        options_json: { worker: { phase: 'apply', lease_token: 'lease' } },
        totals_json: { ...totals },
      }),
      findApplyRowsAfterApplySeq: vi.fn().mockResolvedValue([]),
      maxApplySeq: vi.fn().mockResolvedValue(120),
      countApplyRows: vi.fn().mockResolvedValue(120),
    };
    const orchestration = new ImportWorkerOrchestration({
      jobStore,
      handlers: { LEGACY_OPEN_ITEM: handler },
    } as never);
    // Rows dropped since the check would refuse the job if a batch compared again.
    prisma.legacyDocument.findMany.mockResolvedValue(dropping);
    for (let batch = 0; batch < 3; batch += 1) {
      await expect(
        orchestration.loadBackgroundApplyContext('t1', 'job-1'),
      ).resolves.not.toBeNull();
    }
    expect(prisma.legacyDocument.findMany).toHaveBeenCalledTimes(1);
  });

  it('stores the comparison in the dry-run totals', async () => {
    const { handler, prisma } = build(null, [], [], {
      rows,
      documents: dropping,
    });
    const result = await handler.finishCreate({
      tenantId: 't1',
      jobId: 'job-1',
      totals,
    });
    expect(result.open_items_comparison).toMatchObject({
      current_count: 3,
      incoming_count: 1,
      removed: 2,
    });
    expect(prisma.importJob.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { totals_json: result } }),
    );
  });

  it('compares nothing for a file with error rows', async () => {
    const { handler, prisma } = build(null, [], [], {
      rows,
      documents: dropping,
    });
    await expect(
      handler.finishCreate({
        tenantId: 't1',
        jobId: 'job-1',
        totals: { ...totals, error: 1 },
      }),
    ).resolves.toEqual({ ...totals, error: 1 });
    expect(prisma.legacyDocument.findMany).not.toHaveBeenCalled();
  });
});

describe('LegacyOpenItemImportHandler.apply realtime signal (AUT-2985)', () => {
  function run({
    status = ImportJobStatus.APPLIED,
    failedRows = 0,
    publishedNow = true,
  }: {
    status?: ImportJobStatus;
    failedRows?: number;
    publishedNow?: boolean;
  } = {}) {
    const order: string[] = [];
    const prisma = {
      importJob: {
        findFirst: vi.fn().mockResolvedValue({ migration_run_id: 'run-1' }),
      },
      importJobRow: { count: vi.fn().mockResolvedValue(failedRows) },
      $transaction: vi.fn(async () => {
        order.push('commit');
        return publishedNow ? { asOf: '2026-12-18' } : null;
      }),
    };
    const emit = vi.fn(() => order.push('emit'));
    const handler = new LegacyOpenItemImportHandler(
      prisma as never,
      {} as never,
      { run: vi.fn().mockResolvedValue({ status }) } as never,
      { emitEntityUpdated: emit },
    );
    const apply = handler.apply({
      tenantId: 't1',
      job: { ...job },
      rows: [],
      actorUserId: 'user-1',
    } as never);
    return { apply, emit, order };
  }

  it('sends one event for the published snapshot, after the commit and however many rows it has', async () => {
    const { apply, emit, order } = run();
    await apply;
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith('t1', {
      type: 'LEGACY_OPEN_ITEM_SNAPSHOT',
      action: 'UPDATED',
      entityId: 'run-1',
      asOf: '2026-12-18',
    });
    expect(order).toEqual(['commit', 'emit']);
  });

  it.each([
    ['a batch that is not the last', { status: ImportJobStatus.APPLYING }],
    ['a snapshot with a blocked row', { failedRows: 1 }],
    ['a run that was published before', { publishedNow: false }],
  ])('sends nothing for %s', async (_name, options) => {
    const { apply, emit } = run(options);
    await apply;
    expect(emit).not.toHaveBeenCalled();
  });
});
