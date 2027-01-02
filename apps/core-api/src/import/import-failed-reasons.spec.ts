import { ImportJobStatus } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { readFailedReasons } from './import-failed-reasons.js';

function database(
  pages: Array<Array<{ row_no: number; errors_json: unknown }>>,
) {
  const findMany = vi.fn<() => Promise<unknown>>();
  for (const page of pages) findMany.mockResolvedValueOnce(page);
  return {
    findMany,
    db: { importJobRow: { findMany } } as unknown as Parameters<
      typeof readFailedReasons
    >[0],
  };
}

const row = (row_no: number, code: string, extra: object = {}) => ({
  row_no,
  errors_json: [{ code, message: 'internal', ...extra }],
});

const job = { id: 'job-1', status: ImportJobStatus.APPLIED };

describe('readFailedReasons', () => {
  it('counts the failed rows by code and field, the most frequent first, without messages', async () => {
    const { db, findMany } = database([
      [
        row(1, 'IMPORT_APPLY_FAILED'),
        row(2, 'IMPORT_DUPLICATE_VALUE', { field: 'code' }),
        row(3, 'IMPORT_DUPLICATE_VALUE', { field: 'code' }),
        row(4, 'IMPORT_DUPLICATE_VALUE'),
        { row_no: 5, errors_json: null },
      ],
    ]);

    await expect(readFailedReasons(db, 'tenant-1', job)).resolves.toEqual([
      { code: 'IMPORT_DUPLICATE_VALUE', field: 'code', count: 2 },
      { code: 'IMPORT_APPLY_FAILED', count: 1 },
      { code: 'IMPORT_DUPLICATE_VALUE', count: 1 },
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          import_job_id: 'job-1',
          action: 'ERROR',
        }),
      }),
    );
  });

  it('keeps the values all rows share and marks the ones that differ', async () => {
    const { db } = database([
      [
        row(1, 'X', { params: { value: '1.200', column: 'Preis' } }),
        row(2, 'X', { params: { value: '3.400', column: 'Preis' } }),
      ],
    ]);

    await expect(readFailedReasons(db, 'tenant-1', job)).resolves.toEqual([
      { code: 'X', params: { value: '…', column: 'Preis' }, count: 2 },
    ]);
  });

  it('reads every page of a large job', async () => {
    const first = Array.from({ length: 2000 }, (_, index) =>
      row(index + 1, 'X'),
    );
    const { db, findMany } = database([first, [row(2001, 'X')]]);

    await expect(readFailedReasons(db, 'tenant-1', job)).resolves.toEqual([
      { code: 'X', count: 2001 },
    ]);
    expect(findMany).toHaveBeenCalledTimes(2);
  });

  it('is empty without failed rows and absent while a job is not finished', async () => {
    const { db, findMany } = database([[]]);
    await expect(readFailedReasons(db, 'tenant-1', job)).resolves.toEqual([]);

    findMany.mockClear();
    await expect(
      readFailedReasons(db, 'tenant-1', {
        id: 'job-1',
        status: ImportJobStatus.APPLYING,
      }),
    ).resolves.toBeUndefined();
    expect(findMany).not.toHaveBeenCalled();
  });
});
