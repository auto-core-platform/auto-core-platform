import { ImportRowAction } from '@prisma/client';
import { LegacyOpenItemImportHandler } from './legacy-open-item-import.handler.js';

function build(
  fileRow: { balance_as_of: string; legal_entity_id: string } | null,
  currentRuns: { legal_entity_id: string; day: string }[],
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
    importJobRow: { findFirst: rowFind },
    migrationRun: { findMany: runFind },
  };
  const handler = new LegacyOpenItemImportHandler(
    prisma as never,
    {} as never,
    {} as never,
  );
  return { handler, rowFind, runFind };
}

const job = { id: 'job-1', source_system: 'synthetic', options_json: {} };
const OLD = { balance_as_of: '2026-07-22', legal_entity_id: 'le-1' };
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
