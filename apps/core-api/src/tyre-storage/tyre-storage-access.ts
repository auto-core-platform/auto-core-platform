import { ForbiddenException } from '@nestjs/common';
import type { TenantMemberRole } from '@prisma/client';
import type { TenantContextService } from '../common/services/tenant-context.service.js';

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
  if (!role || !READ_ROLES.has(role)) {
    throw new ForbiddenException('Tyre storage access is not permitted.');
  }
}

export function assertTyreStorageWrite(
  tenantContext: TenantContextService,
): void {
  const role = tenantContext.getAuthenticatedUser()?.role as
    TenantMemberRole | undefined;
  if (!role || !WRITE_ROLES.has(role)) {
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
