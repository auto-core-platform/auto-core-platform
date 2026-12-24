import type { PrismaService } from '../prisma/prisma.service.js';
import { canonicalAuditEntityType } from './audit-entity-type.util.js';
import {
  applyAuditFieldPolicy,
  applyAuditFieldPolicyToDiff,
} from './audit-field-policy.js';

const isCustomerType = (entityType: string): boolean =>
  canonicalAuditEntityType(entityType) === 'Customer';

/** Source of the audit row that marks a customer as erased under GDPR Art. 17 (AUT-2665). */
export const GDPR_ERASURE_AUDIT_SOURCE = 'GDPR_ERASURE';

/**
 * Ids of customers that have a GDPR_ERASURE audit row. Audit rows of these customers written before the field policy
 * may still hold personal data, so reads hide their snapshots and the search skips them until the rows are cleaned.
 * `customerIds` narrows the lookup; omitted, every erased customer of the tenant is returned.
 */
export async function findErasedCustomerIds(
  prisma: Pick<PrismaService, 'auditLog'>,
  tenantId: string,
  customerIds?: readonly string[],
): Promise<Set<string>> {
  if (customerIds && customerIds.length === 0) return new Set();
  const rows = await prisma.auditLog.findMany({
    where: {
      tenant_id: tenantId,
      entity_type: 'Customer',
      source: GDPR_ERASURE_AUDIT_SOURCE,
      ...(customerIds ? { entity_id: { in: [...customerIds] } } : {}),
    },
    select: { entity_id: true },
    distinct: ['entity_id'],
  });
  return new Set(rows.map((row) => row.entity_id));
}

type MaskableAuditRecord = {
  entity_type: string;
  entity_id: string;
  entity_label: string | null;
  before: unknown;
  after: unknown;
  diff: unknown;
  changed_fields: unknown;
  redacted_fields: unknown;
};

/**
 * Loan rows written before AUT-3987 hold the whole booking, and its notes and damage texts can name a driver who has
 * since been erased. The write policy is therefore applied again on read; the stored rows stay as they are.
 */
export function withLoanerBookingReadPolicy<
  T extends Pick<
    MaskableAuditRecord,
    'entity_type' | 'before' | 'after' | 'diff'
  >,
>(record: T): T {
  if (record.entity_type !== 'LoanerBooking') return record;
  return {
    ...record,
    before: applyAuditFieldPolicy(record.entity_type, record.before),
    after: applyAuditFieldPolicy(record.entity_type, record.after),
    diff: applyAuditFieldPolicyToDiff(record.entity_type, record.diff),
  };
}

/**
 * Raw audit rows with the snapshots, diff and label of erased customers removed (one lookup per call, none when the
 * rows hold no customer). Every reader that hands raw rows out uses this, so rows written before the field policy
 * stay protected until they are cleaned. Loan rows get the current field policy (see above).
 */
export async function withoutErasedCustomerData<T extends MaskableAuditRecord>(
  prisma: Pick<PrismaService, 'auditLog'>,
  tenantId: string,
  rows: readonly T[],
): Promise<T[]> {
  const records = rows.map(withLoanerBookingReadPolicy);
  const customerIds = [
    ...new Set(
      records
        .filter((record) => isCustomerType(record.entity_type))
        .map((record) => record.entity_id),
    ),
  ];
  const erased = await findErasedCustomerIds(prisma, tenantId, customerIds);
  if (erased.size === 0) return records;
  return records.map((record) =>
    isCustomerType(record.entity_type) && erased.has(record.entity_id)
      ? {
          ...record,
          entity_label: null,
          before: null,
          after: null,
          diff: null,
          changed_fields: [],
          redacted_fields: [],
        }
      : record,
  );
}
