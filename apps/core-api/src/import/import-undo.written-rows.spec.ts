import { describe, expect, it, vi } from 'vitest';
import { ImportJobStatus, ImportRowAction, Prisma } from '@prisma/client';
import { canOfferUndo, writtenRowsFilter } from './import-undo.helpers.js';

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

describe('canOfferUndo (AUT-3479)', () => {
  it.each([
    ['VEHICLE', true],
    ['LEGACY_INVOICE', false],
    ['STOCK_OPENING_BALANCE', false],
    ['PART', false],
    ['VENDOR', false],
    ['TYRE_SET', false],
  ])('%s: %s', async (entityType, expected) => {
    const client = {
      $queryRaw: vi.fn().mockResolvedValue([{ import_job_id: 'job-1' }]),
    };
    await expect(
      canOfferUndo(client, 'tenant-1', {
        id: 'job-1',
        status: ImportJobStatus.FAILED,
        entity_type: entityType,
      }),
    ).resolves.toBe(expected);
  });
});
