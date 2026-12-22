import { ImportRowAction, Prisma } from '@prisma/client';
import { writtenRowsFilter } from './import-undo.helpers.js';

describe('writtenRowsFilter (AUT-3479)', () => {
  const failedAt = new Date();
  const aborted = {
    entity_type: 'VEHICLE',
    appliedAt: null,
    failed_at: failedAt,
  };

  it('keeps only written rows of an aborted vehicle import', () => {
    expect(writtenRowsFilter(aborted)).toEqual({
      OR: [
        { action: ImportRowAction.CREATE, entity_id: { not: null } },
        {
          action: ImportRowAction.UPDATE,
          before_snapshot_json: { not: Prisma.AnyNull },
        },
      ],
    });
  });

  it.each([
    ['an applied job', { ...aborted, appliedAt: failedAt }],
    ['a job that never failed', { ...aborted, failed_at: null }],
    ['a type without row marks', { ...aborted, entity_type: 'CATALOG_ITEM' }],
  ])('does not narrow %s', (_label, job) => {
    expect(writtenRowsFilter(job)).toEqual({});
  });
});
