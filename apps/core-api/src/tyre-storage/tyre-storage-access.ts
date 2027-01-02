import { ForbiddenException } from '@nestjs/common';
import type { TenantMemberRole } from '@prisma/client';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

/** Workshop desk write: Linear SERVICE_ADVISOR maps to tenant role SALES in ACP. */
const WRITE_ROLES: ReadonlySet<TenantMemberRole> = new Set([
  'OWNER',
  'ADMIN',
  'SALES',
]);

/** "Leitung": may take a disposal back at any time (AUT-4168). */
const MANAGER_ROLES: ReadonlySet<TenantMemberRole> = new Set([
  'OWNER',
  'ADMIN',
]);

export function isTyreStorageManager(
  tenantContext: TenantContextService,
): boolean {
  const role = tenantContext.getAuthenticatedUser()?.role as
    TenantMemberRole | undefined;
  return !!role && MANAGER_ROLES.has(role);
}

/** Fees and season defaults are prices: only "Leitung" changes them, desk roles read (AUT-3453). */
export function assertTyreSettingsWrite(
  tenantContext: TenantContextService,
): void {
  if (
    !isTyreStorageManager(tenantContext) &&
    !TenantContextStorage.isGrantedByCustomRole()
  ) {
    throw new ForbiddenException(
      'Tyre storage settings are changed by managers only.',
    );
  }
}

const READ_ROLES: ReadonlySet<TenantMemberRole> = new Set([
  'OWNER',
  'ADMIN',
  'SALES',
  'TECH',
]);

export function assertTyreStorageRead(
  tenantContext: TenantContextService,
): void {
  const role = tenantContext.getAuthenticatedUser()?.role as
    TenantMemberRole | undefined;
  if (
    (!role || !READ_ROLES.has(role)) &&
    !TenantContextStorage.isGrantedByCustomRole()
  ) {
    throw new ForbiddenException('Tyre storage access is not permitted.');
  }
}

export function assertTyreStorageWrite(
  tenantContext: TenantContextService,
): void {
  const role = tenantContext.getAuthenticatedUser()?.role as
    TenantMemberRole | undefined;
  if (
    (!role || !WRITE_ROLES.has(role)) &&
    !TenantContextStorage.isGrantedByCustomRole()
  ) {
    throw new ForbiddenException(
      'Tyre storage changes are restricted to workshop desk roles.',
    );
  }
}

/**
 * A stronger desk check inside a route that a weaker right opens (booking the fee at check-in, set photos): a
 * custom role needs the right to edit tyre sets, not only the route's right (AUT-4919).
 */
export function assertTyreStorageDesk(
  tenantContext: TenantContextService,
): void {
  const role = tenantContext.getAuthenticatedUser()?.role as
    TenantMemberRole | undefined;
  if (
    (!role || !WRITE_ROLES.has(role)) &&
    !TenantContextStorage.getCustomRolePermissions().has('tyre.set.update')
  ) {
    throw new ForbiddenException(
      'Tyre storage changes are restricted to workshop desk roles.',
    );
  }
}

/** Inspection records condition only; technicians may capture it. */
export function assertTyreStorageInspect(
  tenantContext: TenantContextService,
): void {
  assertTyreStorageRead(tenantContext);
}

/**
 * Einlagern, Auslagern and Umlagern are open to technicians (AUT-4182). Dispose and the storage fee stay with the
 * workshop desk.
 */
export function assertTyreStorageEvent(
  tenantContext: TenantContextService,
  eventType:
    | 'CHECK_IN'
    | 'CHECK_OUT'
    | 'MOVED'
    | 'DISPOSED'
    | 'DISPOSAL_REVERTED'
    | 'INSPECTED',
  billsStorageFee: boolean,
): void {
  if (eventType === 'INSPECTED') {
    assertTyreStorageInspect(tenantContext);
  } else if (billsStorageFee) {
    assertTyreStorageDesk(tenantContext);
  } else if (eventType === 'DISPOSED' || eventType === 'DISPOSAL_REVERTED') {
    assertTyreStorageWrite(tenantContext);
  } else {
    assertTyreStorageRead(tenantContext);
  }
}

/** The storage fee of a set is desk information; technicians never receive it (AUT-4182). */
export function canSeeTyreStorageFee(
  tenantContext: TenantContextService,
): boolean {
  const role = tenantContext.getAuthenticatedUser()?.role as
    TenantMemberRole | undefined;
  return (
    Boolean(role && WRITE_ROLES.has(role)) ||
    // A custom role that edits tyre sets bills the fee.
    TenantContextStorage.getCustomRolePermissions().has('tyre.set.update')
  );
}
