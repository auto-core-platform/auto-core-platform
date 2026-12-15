import type { AuditFieldDiff, AuditJsonValue } from './audit.types.js';
import { REDACTED_VALUE } from './audit-redaction.util.js';

/**
 * AUT-2665: per-model allowlist of audit columns that carry no personal data (ids, enums, flags, numbers, timestamps).
 * A model listed here is default-deny: every column outside its allowlist (also a column added later) is written to
 * `before`/`after`/`diff` as a field name plus a redaction marker, never as a value.
 * Models not listed keep their full snapshots until their own allowlist lands (follow-up ticket).
 */
const AUDIT_FIELD_ALLOWLIST: Readonly<Record<string, ReadonlySet<string>>> = {
  Customer: new Set([
    'id',
    'tenant_id',
    'type',
    'block_level',
    'contact_email_ok',
    'preferred_language',
    'legacy_restricted_at',
    'payment_terms_days',
    'default_bill_to_customer_id',
    'labor_price_group_id',
    'createdAt',
    'updatedAt',
  ]),
};

export function hasAuditFieldPolicy(model: string): boolean {
  return model in AUDIT_FIELD_ALLOWLIST;
}

const isRecord = (value: unknown): value is Record<string, AuditJsonValue> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isAllowed(model: string, field: string): boolean {
  return AUDIT_FIELD_ALLOWLIST[model]?.has(field) ?? false;
}

/** Row snapshot with every non-allowlisted column replaced by the redaction marker. */
export function maskAuditSnapshot(
  model: string,
  snapshot: AuditJsonValue,
): { value: AuditJsonValue; maskedFields: string[] } {
  if (!hasAuditFieldPolicy(model) || !isRecord(snapshot)) {
    return { value: snapshot, maskedFields: [] };
  }
  const value: Record<string, AuditJsonValue> = {};
  const maskedFields: string[] = [];
  for (const [field, fieldValue] of Object.entries(snapshot)) {
    if (isAllowed(model, field)) {
      value[field] = fieldValue;
    } else {
      value[field] = REDACTED_VALUE;
      maskedFields.push(field);
    }
  }
  return { value, maskedFields };
}

/** Field diff with the values of non-allowlisted columns replaced by the marker; the changed flag stays. */
export function maskAuditDiff(
  model: string,
  diff: Record<string, AuditFieldDiff>,
): { diff: Record<string, AuditFieldDiff>; maskedFields: string[] } {
  if (!hasAuditFieldPolicy(model)) {
    return { diff, maskedFields: [] };
  }
  const masked: Record<string, AuditFieldDiff> = {};
  const maskedFields: string[] = [];
  for (const [field, entry] of Object.entries(diff)) {
    if (isAllowed(model, field)) {
      masked[field] = entry;
    } else {
      masked[field] = {
        before: REDACTED_VALUE,
        after: REDACTED_VALUE,
        changed: true,
        redacted: true,
      };
      maskedFields.push(field);
    }
  }
  return { diff: masked, maskedFields };
}
