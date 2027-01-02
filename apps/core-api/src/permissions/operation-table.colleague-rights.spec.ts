import { describe, expect, it } from 'vitest';
import { OPERATION_TABLE } from './operation-table.js';
import { legacyAccess } from './permission-resolver.js';

/** AUT-3057: the personnel routes outside the employee controllers that SALES lost. */
describe('personnel rights of SALES (AUT-3057)', () => {
  const OWNER_ADMIN_ONLY = [
    'TenantMemberController.findAll',
    'HrController.getWorkSchedule',
  ];

  it.each(
    OWNER_ADMIN_ONLY.flatMap((operation) =>
      (
        [
          ['OWNER', true],
          ['ADMIN', true],
          ['SALES', false],
          ['TECH', false],
          ['ACCOUNTING', false],
          ['DEMO', false],
        ] as const
      ).map(([role, held]) => [role, operation, held] as const),
    ),
  )('%s may call %s: %s', (role, operation, held) => {
    const entry = OPERATION_TABLE[operation];
    if (entry?.kind !== 'protected') throw new Error(`${operation} missing`);
    const { permissions } = legacyAccess(role);
    expect(entry.permissions.every((id) => permissions.has(id))).toBe(held);
  });

  it('keeps SALES the name list and the team absences (attendance)', () => {
    const { permissions } = legacyAccess('SALES');
    expect(permissions.has('employee.read')).toBe(true);
    expect(permissions.has('hr.leave.read')).toBe(true);
    for (const lost of [
      'employee.create',
      'employee.update',
      'employee.delete',
      'employee.details.read',
      'hr.schedule.read',
    ] as const) {
      expect(permissions.has(lost)).toBe(false);
    }
  });
});
