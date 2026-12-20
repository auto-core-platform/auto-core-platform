import { ImportRowAction } from '@prisma/client';
import { LegacyOpenItemImportHandler } from './legacy-open-item-import.handler.js';

function build(olderRow: { row_no: number } | null) {
  const findFirst = jest.fn().mockResolvedValue(olderRow);
  const prisma = { importJobRow: { findFirst } };
  const handler = new LegacyOpenItemImportHandler(
    prisma as never,
    {} as never,
    {} as never,
  );
  return { handler, findFirst };
}

const job = {
  id: 'job-1',
  source_system: 'incadea',
  options_json: {},
};

describe('LegacyOpenItemImportHandler.prepareApply', () => {
  it('requires a confirmation when the file is older than the current snapshot', async () => {
    const { handler, findFirst } = build({ row_no: 2 });
    await expect(
      handler.prepareApply({ tenantId: 't1', job, effectiveOptions: {} }),
    ).rejects.toMatchObject({
      response: { code: 'IMPORT_OLDER_SNAPSHOT_REQUIRES_CONFIRMATION' },
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 't1',
          import_job_id: 'job-1',
          action: ImportRowAction.CREATE,
        }),
      }),
    );
  });

  it('applies the older file once it is confirmed', async () => {
    const { handler, findFirst } = build({ row_no: 2 });
    await expect(
      handler.prepareApply({
        tenantId: 't1',
        job,
        effectiveOptions: { accept_older_snapshot: true },
      }),
    ).resolves.toEqual({ vendor: null });
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('applies a file that is not older without a confirmation', async () => {
    const { handler } = build(null);
    await expect(
      handler.prepareApply({ tenantId: 't1', job, effectiveOptions: {} }),
    ).resolves.toEqual({ vendor: null });
  });
});
