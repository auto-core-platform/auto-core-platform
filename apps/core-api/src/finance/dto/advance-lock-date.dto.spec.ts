import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AdvanceLockDateDto } from './advance-lock-date.dto.js';

const errorsFor = (lock_date: unknown) =>
  validate(plainToInstance(AdvanceLockDateDto, { lock_date }));

describe('AdvanceLockDateDto (AUT-2891)', () => {
  it('accepts a full calendar day', async () => {
    await expect(errorsFor('2025-10-31')).resolves.toEqual([]);
  });

  it.each([
    '2025-10',
    '2025',
    '2025-02-30',
    '2025-10-31T00:00:00.000Z',
    '',
    null,
  ])('rejects %o', async (value) => {
    await expect(errorsFor(value)).resolves.toHaveLength(1);
  });
});
