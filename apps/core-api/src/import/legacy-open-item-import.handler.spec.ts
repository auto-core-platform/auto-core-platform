import { ImportJobStatus, ImportRowAction } from '@prisma/client';
import { LegacyOpenItemImportHandler } from './legacy-open-item-import.handler.js';

function build(
  fileRow: { balance_as_of: string; legal_entity_id: string } | null,
  currentRuns: { legal_entity_id: string; day: string }[],
  errorRows: { row_no: number; entity_id: null; errors_json: unknown }[] = [],
) {
  const rowFind = jest
    .fn()
    .mockResolvedValue(fileRow ? { normalized_json: fileRow } : null);
  const runFind = jest.fn().mockResolvedValue(
    currentRuns.map((run) => ({
      legal_entity_id: run.legal_entity_id,
      manifest_json: { open_items_as_of: run.day },
    })),
  );
  const prisma = {
    importJobRow: {
      findFirst: rowFind,
      findMany: jest.fn().mockResolvedValue(errorRows),
    },
    migrationRun: { findMany: runFind },
  };
  const handler = new LegacyOpenItemImportHandler(
    prisma as never,
    {} as never,
    {} as never,
    { emitEntityUpdated: jest.fn() },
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
        findFirst: jest.fn().mockResolvedValue({ migration_run_id: 'run-1' }),
      },
      importJobRow: { count: jest.fn().mockResolvedValue(failedRows) },
      $transaction: jest.fn(async () => {
        order.push('commit');
        return publishedNow ? { asOf: '2026-12-18' } : null;
      }),
    };
    const emit = jest.fn(() => order.push('emit'));
    const handler = new LegacyOpenItemImportHandler(
      prisma as never,
      {} as never,
      { run: jest.fn().mockResolvedValue({ status }) } as never,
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
