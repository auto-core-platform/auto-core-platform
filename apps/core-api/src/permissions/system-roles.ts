import type { Prisma } from '@prisma/client';
import { isPermissionId, type PermissionId } from './permission-catalogue.js';
import { legacyAccess } from './permission-resolver.js';
import { acquireTenantAuthorizationLock } from './authorization-lock.js';

export const SYSTEM_ROLE_KEYS = [
  'ADMIN',
  'TECH',
  'SALES',
  'ACCOUNTING',
] as const;

export type SystemRoleKey = (typeof SYSTEM_ROLE_KEYS)[number];

export type SystemRoleDefinition = {
  key: SystemRoleKey;
  /** Stored as `TenantRole.name`; the English name is the display fallback for the later role UI. */
  nameDe: string;
  nameEn: string;
  /** TECH selects the simplified mechanic shell; presentation only (ADR-0034 §2). */
  uiProfile: 'MECHANIC' | 'STANDARD';
  permissions: readonly PermissionId[];
};

/** Catalogue validation: a role definition may only hold known permission identifiers. */
export function assertKnownPermissionIds(
  ids: readonly string[],
): asserts ids is readonly PermissionId[] {
  const unknown = ids.filter((id) => !isPermissionId(id));
  if (unknown.length > 0) {
    throw new Error(`Unknown permission ids: ${unknown.join(', ')}`);
  }
}

function permissionsOf(key: SystemRoleKey): readonly PermissionId[] {
  const ids = [...legacyAccess(key).permissions].sort();
  assertKnownPermissionIds(ids);
  return ids;
}

/** Code-managed protected roles. The permissions are the legacy adapter's, so shadow and legacy cannot diverge. */
export function systemRoleDefinitions(): readonly SystemRoleDefinition[] {
  return [
    {
      key: 'ADMIN',
      nameDe: 'Administration',
      nameEn: 'Administration',
      uiProfile: 'STANDARD',
      permissions: permissionsOf('ADMIN'),
    },
    {
      key: 'TECH',
      nameDe: 'Werkstatt',
      nameEn: 'Workshop',
      uiProfile: 'MECHANIC',
      permissions: permissionsOf('TECH'),
    },
    {
      key: 'SALES',
      nameDe: 'Verkauf',
      nameEn: 'Sales',
      uiProfile: 'STANDARD',
      permissions: permissionsOf('SALES'),
    },
    {
      key: 'ACCOUNTING',
      nameDe: 'Buchhaltung',
      nameEn: 'Accounting',
      uiProfile: 'STANDARD',
      permissions: permissionsOf('ACCOUNTING'),
    },
  ];
}

export type SystemRoleTx = Pick<Prisma.TransactionClient, 'tenantRole'> &
  Parameters<typeof acquireTenantAuthorizationLock>[0];

/**
 * Upserts the protected roles of one tenant on `(tenant_id, system_key)` and returns their ids by key.
 * A role whose code definition changed gets its `version` advanced. Takes the tenant authorization lock first.
 */
export async function ensureSystemRoles(
  tx: SystemRoleTx,
  tenantId: string,
): Promise<Map<SystemRoleKey, string>> {
  await acquireTenantAuthorizationLock(tx, tenantId);
  const existing = await tx.tenantRole.findMany({
    where: { tenant_id: tenantId, system_key: { not: null } },
  });
  const byKey = new Map(existing.map((row) => [row.system_key, row]));
  const ids = new Map<SystemRoleKey, string>();
  for (const definition of systemRoleDefinitions()) {
    const data = {
      name: definition.nameDe,
      permission_ids: [...definition.permissions],
      ui_profile: definition.uiProfile,
      is_active: true,
    };
    const row = byKey.get(definition.key);
    if (!row) {
      const created = await tx.tenantRole.create({
        data: { tenant_id: tenantId, system_key: definition.key, ...data },
        select: { id: true },
      });
      ids.set(definition.key, created.id);
      continue;
    }
    if (isDrifted(row, data)) {
      await tx.tenantRole.update({
        where: { id: row.id },
        data: { ...data, version: { increment: 1 } },
      });
    }
    ids.set(definition.key, row.id);
  }
  return ids;
}

function isDrifted(
  row: {
    name: string;
    permission_ids: string[];
    ui_profile: string;
    is_active: boolean;
  },
  data: {
    name: string;
    permission_ids: string[];
    ui_profile: string;
    is_active: boolean;
  },
): boolean {
  return (
    row.name !== data.name ||
    row.ui_profile !== data.ui_profile ||
    row.is_active !== data.is_active ||
    row.permission_ids.join('\u0000') !== data.permission_ids.join('\u0000')
  );
}
