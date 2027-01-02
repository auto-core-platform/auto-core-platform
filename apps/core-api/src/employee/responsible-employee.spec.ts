import { describe, expect, it, vi } from 'vitest';
import {
  EMPLOYEE_IDS_PATTERN,
  PERSON_IDS_PATTERN,
  assertActiveEmployee,
  parsePersonFilter,
  resolveOwnPersonFilter,
} from './responsible-employee.js';

const ID = '550e8400-e29b-41d4-a716-446655440000';

describe('person filter (AUT-4906)', () => {
  it.each([
    [ID, true, true],
    [`none,${ID}`, true, true],
    ['me', false, true],
    ['', false, false],
    ['eva', false, false],
    [`${ID},`, false, false],
  ])('pattern of "%s"', (value, employeeIds, personIds) => {
    expect(EMPLOYEE_IDS_PATTERN.test(value)).toBe(employeeIds);
    expect(PERSON_IDS_PATTERN.test(value)).toBe(personIds);
  });

  it('splits ids and "none" and ignores a left-over "me"', () => {
    expect(parsePersonFilter(`me,none,${ID}`)).toEqual({
      ids: [ID],
      none: true,
    });
    expect(parsePersonFilter('me')).toEqual({ ids: [], none: false });
  });

  describe('resolveOwnPersonFilter', () => {
    const user = { userId: 'u-1', email: 'eva@example.com' };
    const resolve = (employee: { id: string } | null, value: string) => {
      const findFirst = vi.fn().mockResolvedValue(employee);
      const result = resolveOwnPersonFilter(
        { employee: { findFirst } } as never,
        user,
        'tenant-1',
        value,
      );
      return { result, findFirst };
    };

    it('replaces "me" with the own employee', async () => {
      await expect(resolve({ id: 'emp-1' }, 'me,none').result).resolves.toBe(
        'emp-1,none',
      );
    });

    it('keeps "me" without an employee, so nothing matches it', async () => {
      await expect(resolve(null, 'me').result).resolves.toBe('me');
    });

    it('reads no employee without "me"', async () => {
      const { result, findFirst } = resolve({ id: 'emp-1' }, 'none');
      await expect(result).resolves.toBe('none');
      expect(findFirst).not.toHaveBeenCalled();
    });
  });
});

describe('assertActiveEmployee (AUT-4906)', () => {
  const check = (found: number) => {
    const count = vi.fn().mockResolvedValue(found);
    const result = assertActiveEmployee(
      { employee: { count } } as never,
      'tenant-1',
      'emp-1',
      { code: 'SOME_CODE', message: 'No.' },
    );
    return { result, count };
  };

  it('accepts an active employee of the tenant', async () => {
    const { result, count } = check(1);
    await expect(result).resolves.toBeUndefined();
    expect(count).toHaveBeenCalledWith({
      where: { id: 'emp-1', tenant_id: 'tenant-1', is_active: true },
    });
  });

  it('answers 422 with the given code otherwise', async () => {
    await expect(check(0).result).rejects.toMatchObject({
      status: 422,
      response: { code: 'SOME_CODE' },
    });
  });
});
