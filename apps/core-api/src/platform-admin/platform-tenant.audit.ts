import type { Prisma, PrismaClient, Tenant } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import { buildAuditLogCreateData } from '../prisma/prisma-audit.extension.js';
import { platformMembershipAuditActor } from '../tenant-member/tenant-member.audit.js';
import type { PlatformTenantHistoryEntryDto } from './dto/platform-tenant-history.dto.js';

/** `entity_type` of platform changes to a tenant row; `entity_id` is the target tenant id (AUT-1511). */
export const PLATFORM_TENANT_AUDIT_ENTITY = 'Tenant';

type AuditLogDelegate = {
  create: PrismaClient['auditLog']['create'];
};

type TenantAuditFields = Pick<
  Tenant,
  | 'name'
  | 'slug'
  | 'is_active'
  | 'custom_fields_enabled'
  | 'public_api_write_enabled'
  | 'counter_collective_billing_enabled'
>;

/** Business columns a platform operator can change. Timestamps and ids are not history. */
export function tenantAuditSnapshot(row: TenantAuditFields) {
  return {
    name: row.name,
    slug: row.slug,
    isActive: row.is_active,
    customFieldsEnabled: row.custom_fields_enabled,
    publicApiWriteEnabled: row.public_api_write_enabled,
    counterCollectiveBillingEnabled: row.counter_collective_billing_enabled,
  };
}

/**
 * Writes the history row into the platform write's own transaction, with the target
 * tenant's id as `tenant_id` and the super admin as actor. An update that changes nothing
 * writes no row.
 */
export async function recordPlatformTenantAudit(
  auditLog: AuditLogDelegate,
  input: {
    actor: AuthenticatedUser;
    tenantId: string;
    action: 'CREATE' | 'UPDATE';
    before: TenantAuditFields | null;
    after: TenantAuditFields;
  },
): Promise<void> {
  const data = buildAuditLogCreateData({
    actor: platformMembershipAuditActor(input.actor, input.tenantId),
    model: PLATFORM_TENANT_AUDIT_ENTITY,
    entityId: input.tenantId,
    action: input.action,
    before: input.before ? tenantAuditSnapshot(input.before) : null,
    after: tenantAuditSnapshot(input.after),
  });
  if (!data) {
    return;
  }
  await auditLog.create({ data: data as Prisma.AuditLogUncheckedCreateInput });
}

type AuditRow = {
  id: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE';
  actor_user_id: string | null;
  occurred_at: Date;
  before: unknown;
  after: unknown;
  changed_fields: unknown;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function mapPlatformTenantHistoryEntry(
  row: AuditRow,
  actorEmail: string | null = null,
): PlatformTenantHistoryEntryDto {
  const before = asRecord(row.before);
  const after = asRecord(row.after);
  const fields =
    row.action === 'CREATE'
      ? Object.keys(after)
      : Array.isArray(row.changed_fields)
        ? (row.changed_fields as string[])
        : [];
  return {
    id: row.id,
    action: row.action,
    actorUserId: row.actor_user_id,
    actorEmail,
    occurredAt: row.occurred_at,
    changes: fields.map((field) => ({
      field,
      before: field in before ? JSON.stringify(before[field]) : null,
      after: field in after ? JSON.stringify(after[field]) : null,
    })),
  };
}
