import { describe, expect, it } from 'vitest';
import { ImportEntityType, ImportRowAction } from '@prisma/client';
import { ApplyRowStaleError } from './import-apply.errors.js';
import { assertApplyRowIsFresh } from './import-apply.freshness.js';

/** Checks a planned CREATE of `X1` while its external id is mapped to `mapped`. */
const check = (mapped: string | null, replaces_entity_id?: string) =>
  assertApplyRowIsFresh(
    {
      externalIdMapping: {
        findFirst: () =>
          Promise.resolve(mapped === null ? null : { entity_id: mapped }),
      },
    } as never,
    'tenant',
    ImportEntityType.OPEN_WORKSHOP_ORDER,
    'legacy-dms',
    {
      row_no: 1,
      external_id: 'X1',
      action: ImportRowAction.CREATE,
      normalized_json: { external_id: 'X1', replaces_entity_id },
    } as never,
  );

describe('assertApplyRowIsFresh', () => {
  it('lets a CREATE replace only the record it was planned to replace', async () => {
    await expect(check(null)).resolves.toBeUndefined();
    await expect(check('old', 'old')).resolves.toBeUndefined();
    await expect(check('old')).rejects.toThrow(ApplyRowStaleError);
    // Another preview replaced the same record first.
    await expect(check('new', 'old')).rejects.toThrow(ApplyRowStaleError);
  });
});
