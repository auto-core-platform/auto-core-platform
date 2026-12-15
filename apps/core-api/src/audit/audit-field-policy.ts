/**
 * Field policy of audit rows for models that hold personal data (AUT-2667).
 *
 * Default-deny: a model listed in `AUDIT_FIELD_ALLOWLIST` logs only the fields on its list plus identifier columns
 * (`id`, `*_id`). A model listed without fields logs only IDs. Every other field keeps its name in the row, but the
 * value is replaced by `AUDIT_OMITTED_MARKER`, so the log shows that a field changed, never what it held.
 * `AUDIT_DENIED_FIELDS` is the narrower form for models that stay fully audited except for single personal fields.
 * Models in neither table are logged unchanged.
 */

export const AUDIT_OMITTED_MARKER = '[OMITTED]';

export type AuditFieldPolicyTables = {
  allowlist: Readonly<Record<string, readonly string[]>>;
  denied: Readonly<Record<string, readonly string[]>>;
};

const TIMESTAMPS = ['createdAt', 'updatedAt'] as const;

export const AUDIT_FIELD_ALLOWLIST: Readonly<
  Record<string, readonly string[]>
> = {
  LeaveRequest: [
    'start_on',
    'end_on',
    'status',
    'leave_type',
    'minutes_charged',
    'day_part',
    'decided_at',
    ...TIMESTAMPS,
  ],
  // iban and bic stay: the bank-history of a vendor (AUT-1828) reads them from the log and masks them when read.
  Vendor: [
    'iban',
    'bic',
    'is_active',
    'payment_term_days',
    'skonto_days',
    'skonto_percent',
    ...TIMESTAMPS,
  ],
  Employee: [
    'role',
    'is_active',
    'sort_order',
    'hired_on',
    'annual_leave_minutes',
    ...TIMESTAMPS,
  ],
  TenantMember: [
    'role',
    'is_active',
    'scope_epoch',
    'demo_access_expires_at',
    'is_owner',
    'is_demo',
    'authorization_version',
    ...TIMESTAMPS,
  ],
  VehicleParty: ['role', 'valid_from', 'valid_to', 'source', ...TIMESTAMPS],
};

/** Holder reference of a vehicle: the reference columns are IDs, the free-text reservation note is not. */
export const AUDIT_DENIED_FIELDS: Readonly<Record<string, readonly string[]>> =
  {
    Vehicle: ['reservation_note'],
  };

const DEFAULT_TABLES: AuditFieldPolicyTables = {
  allowlist: AUDIT_FIELD_ALLOWLIST,
  denied: AUDIT_DENIED_FIELDS,
};

/** Columns ending in `_id` are references, except the VAT identification number. */
const NON_REFERENCE_ID_FIELDS: ReadonlySet<string> = new Set(['vat_id']);

function isIdentifierField(field: string): boolean {
  return (
    field === 'id' ||
    (field.endsWith('_id') && !NON_REFERENCE_ID_FIELDS.has(field))
  );
}

/** True when the model's audit rows are filtered by the field policy. */
export function hasAuditFieldPolicy(
  model: string,
  tables: AuditFieldPolicyTables = DEFAULT_TABLES,
): boolean {
  return model in tables.allowlist || model in tables.denied;
}

/** True when the model's audit rows must carry no name-derived `entity_label`. */
export function isAuditLabelSuppressed(
  model: string,
  tables: AuditFieldPolicyTables = DEFAULT_TABLES,
): boolean {
  return model in tables.allowlist;
}

/** Whether the value of `field` may be written to the audit row of `model`. */
export function isAuditFieldAllowed(
  model: string,
  field: string,
  tables: AuditFieldPolicyTables = DEFAULT_TABLES,
): boolean {
  const allowed = tables.allowlist[model];
  if (allowed) {
    return isIdentifierField(field) || allowed.includes(field);
  }
  return !tables.denied[model]?.includes(field);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Replaces the value of every field the policy does not allow by the marker; field names stay. */
export function applyAuditFieldPolicy(
  model: string,
  value: unknown,
  tables: AuditFieldPolicyTables = DEFAULT_TABLES,
): unknown {
  if (!hasAuditFieldPolicy(model, tables) || !isRecord(value)) {
    return value;
  }
  const result: Record<string, unknown> = {};
  for (const [field, fieldValue] of Object.entries(value)) {
    result[field] = isAuditFieldAllowed(model, field, tables)
      ? fieldValue
      : AUDIT_OMITTED_MARKER;
  }
  return result;
}

/** Same for a `{ field: { before, after } }` diff; a field entry that is not a before/after pair is replaced whole. */
export function applyAuditFieldPolicyToDiff(
  model: string,
  diff: unknown,
  tables: AuditFieldPolicyTables = DEFAULT_TABLES,
): unknown {
  if (!hasAuditFieldPolicy(model, tables) || !isRecord(diff)) {
    return diff;
  }
  const result: Record<string, unknown> = {};
  for (const [field, entry] of Object.entries(diff)) {
    if (isAuditFieldAllowed(model, field, tables)) {
      result[field] = entry;
    } else if (isRecord(entry) && ('before' in entry || 'after' in entry)) {
      result[field] = {
        before: AUDIT_OMITTED_MARKER,
        after: AUDIT_OMITTED_MARKER,
      };
    } else {
      result[field] = AUDIT_OMITTED_MARKER;
    }
  }
  return result;
}
