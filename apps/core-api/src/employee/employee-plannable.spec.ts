import { EmployeeRole } from '@prisma/client';
import { isPlannable, plannableChange } from './employee-plannable.js';

describe('employee plannability (AUT-3066)', () => {
  it.each([
    ['mechanic without a setting', EmployeeRole.MECHANIC, null, true],
    ['apprentice without a setting', EmployeeRole.APPRENTICE, null, false],
    ['apprentice switched on', EmployeeRole.APPRENTICE, true, true],
    ['working workshop manager switched on', EmployeeRole.WORKSHOP_MANAGER, true, true],
    ['mechanic switched off', EmployeeRole.MECHANIC, false, false],
  ])('%s', (_name, role, plannable, expected) => {
    expect(isPlannable({ role, plannable })).toBe(expected);
  });

  it('stores an explicit setting', () => {
    expect(
      plannableChange({ role: EmployeeRole.APPRENTICE }, { plannable: true }),
    ).toEqual({ plannable: true });
  });

  it('drops the setting when the new role has another default', () => {
    expect(
      plannableChange(
        { role: EmployeeRole.APPRENTICE },
        { role: EmployeeRole.MECHANIC },
      ),
    ).toEqual({ plannable: null });
  });

  it('keeps the setting when the default stays the same', () => {
    expect(
      plannableChange(
        { role: EmployeeRole.APPRENTICE },
        { role: EmployeeRole.WORKSHOP_MANAGER },
      ),
    ).toEqual({});
  });
});
