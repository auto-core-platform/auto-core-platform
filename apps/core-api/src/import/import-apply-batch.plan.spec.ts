import { describe, expect, it } from 'vitest';
import { IMPORT_APPLY_BATCH_SIZE } from './import.constants.js';
import { planImportApplyBatch } from './import-apply-batch.plan.js';
import { ImportRowAction } from '@prisma/client';

describe('planImportApplyBatch', () => {
  it('slices a background page by batch size when rows are pre-ordered by apply_seq', () => {
    const rows = Array.from(
      { length: IMPORT_APPLY_BATCH_SIZE + 1 },
      (_, index) => ({
        row_no: index + 1,
        apply_seq: index + 1,
        action: ImportRowAction.SKIP,
        entity_id: null,
        external_id: `ext-${index + 1}`,
        normalized_json: {},
      }),
    );
    const plan = planImportApplyBatch(rows, {
      stopAfterBatch: true,
      useApplySequence: true,
      resumeAfterApplySeq: 0,
      hasMoreRowsAfterBatch: true,
    });
    expect(plan.batchRows).toHaveLength(IMPORT_APPLY_BATCH_SIZE);
    expect(plan.batchIncomplete).toBe(true);
  });

  it('takes the batch size of the handler when one is set', () => {
    const rows = Array.from(
      { length: IMPORT_APPLY_BATCH_SIZE * 3 },
      (_, i) => ({
        row_no: i + 1,
        apply_seq: i + 1,
        action: ImportRowAction.CREATE,
        entity_id: null,
        external_id: `ext-${i + 1}`,
        normalized_json: {},
      }),
    );
    const plan = planImportApplyBatch(rows, {
      stopAfterBatch: true,
      useApplySequence: true,
      batchSize: IMPORT_APPLY_BATCH_SIZE * 2,
    });
    expect(plan.batchRows).toHaveLength(IMPORT_APPLY_BATCH_SIZE * 2);
    expect(plan.batchIncomplete).toBe(true);
  });
});
