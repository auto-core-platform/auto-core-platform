import type { PermissionId } from '../permissions/permission-catalogue.js';

/**
 * Scope names for tenant API keys (ADR-0026, ADR-0042). Write scopes are `<resource>:write` and never
 * imply the read scope. A route is callable with an API key only when it declares exactly one of these scopes.
 */
export const PUBLIC_API_READ_SCOPES = [
  'customers:read',
  'vehicles:read',
  'invoices:read',
  'workshop-orders:read',
  'stock:read',
] as const;

export const PUBLIC_API_WRITE_SCOPES = ['appointments:write'] as const;

export const PUBLIC_API_SCOPES = [
  ...PUBLIC_API_READ_SCOPES,
  ...PUBLIC_API_WRITE_SCOPES,
] as const;

export type PublicApiScope = (typeof PUBLIC_API_SCOPES)[number];
export type PublicApiWriteScope = (typeof PUBLIC_API_WRITE_SCOPES)[number];

export function isPublicApiWriteScope(scope: string): boolean {
  return (PUBLIC_API_WRITE_SCOPES as readonly string[]).includes(scope);
}

/**
 * Permissions a key creator must hold to grant a write scope (ADR-0042 section 3). Site permissions must be
 * held at every active site of the tenant, because a key is tenant-wide. Read scopes keep the grant rules of
 * ADR-0026 and are not checked here.
 */
export const PUBLIC_API_WRITE_SCOPE_PERMISSIONS: Readonly<
  Record<
    PublicApiWriteScope,
    { tenant: readonly PermissionId[]; site: readonly PermissionId[] }
  >
> = {
  'appointments:write': {
    tenant: ['customer.create', 'vehicle.create'],
    site: ['workshop.order.create'],
  },
};
