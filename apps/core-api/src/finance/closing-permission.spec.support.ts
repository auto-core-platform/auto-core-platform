import { expect } from 'vitest';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { legacyAccessOfRole } from '../permissions/permission-resolver.js';

/** Runs a booking as the signed-in member of this role, as `PermissionGuard` leaves the request. */
export function asMember<T>(role: string, run: () => T): T {
  return TenantContextStorage.run(() => {
    TenantContextStorage.setUser({
      userId: 'uid-1',
      email: '',
      tenantId: 'tenant-1',
      role,
    });
    TenantContextStorage.setMemberPermissions(
      legacyAccessOfRole(role).permissions,
    );
    return run();
  });
}

/** Settings of a company whose month is in closing up to this day; nothing is locked. */
export const inClosingUntil = (day: string) => ({
  lock_date: null,
  closing_date: new Date(`${day}T00:00:00.000Z`),
});

export const refusedInClosing = (lockDay?: string) => ({
  status: 422,
  response: expect.objectContaining({
    code: 'FISCAL_PERIOD_IN_CLOSING',
    ...(lockDay && { lockDay }),
  }),
});
