import { Prisma } from '@prisma/client';
import { readErrorCause } from '../common/prisma/is-retryable-transaction-error.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';

type ConstraintKind = 'unique' | 'foreign_key' | 'check';

export type ConstraintViolation = {
  kind: ConstraintKind;
  /** Database name of the constraint. For mapping only, never stored or returned. */
  constraint?: string;
};

/** SQLSTATE and driver adapter kind of the violations an import row can run into. */
const KINDS: Readonly<Record<string, ConstraintKind>> = {
  '23505': 'unique',
  '23503': 'foreign_key',
  '23001': 'foreign_key',
  '23514': 'check',
  P2002: 'unique',
  P2003: 'foreign_key',
  UniqueConstraintViolation: 'unique',
  ForeignKeyConstraintViolation: 'foreign_key',
  RestrictViolation: 'foreign_key',
};

const MAX_CAUSE_DEPTH = 8;

type ErrorNode = {
  code?: unknown;
  originalCode?: unknown;
  originalMessage?: unknown;
  message?: unknown;
  kind?: unknown;
  constraint?: { index?: unknown } | null;
  meta?: { driverAdapterError?: unknown };
};

function nodeKind(node: ErrorNode): ConstraintKind | undefined {
  return [node.originalCode, node.code, node.kind]
    .map((name) => (typeof name === 'string' ? KINDS[name] : undefined))
    .find((kind) => kind !== undefined);
}

function nodeConstraint(node: ErrorNode): string | undefined {
  if (typeof node.constraint?.index === 'string') return node.constraint.index;
  // A check violation names its constraint only in the database message.
  const text = node.originalMessage ?? node.message;
  return typeof text === 'string'
    ? /constraint [`"]([A-Za-z0-9_]+)[`"]/.exec(text)?.[1]
    : undefined;
}

/** The unique, foreign key or check violation behind an error, if there is one. */
export function readConstraintViolation(
  error: unknown,
): ConstraintViolation | undefined {
  let current = error;
  let kind: ConstraintKind | undefined;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current; depth++) {
    const node = current as ErrorNode;
    kind ??= nodeKind(node);
    const constraint = kind ? nodeConstraint(node) : undefined;
    if (kind && constraint) return { kind, constraint };
    current = node.meta?.driverAdapterError ?? readErrorCause(current);
  }
  return kind ? { kind } : undefined;
}

type FieldRule = {
  pattern: RegExp;
  /** Import field keys; the first one the job maps is named. */
  fields: readonly string[];
  code?: string;
};

const FIELD_RULES: readonly FieldRule[] = [
  {
    pattern: /^brands_(tenant_id_)?(normalized_)?name_key$/,
    fields: ['make', 'brand'],
    code: IMPORT_ERROR_CODES.BRAND_CONFLICT,
  },
  {
    pattern: /^catalog_items_(tenant_id_)?sku(_ci)?_key$/,
    fields: ['sku', 'supplier_article_no', 'external_id'],
  },
  // The database cuts long constraint names off.
  {
    pattern: /^catalog_items_tenant_id_source_system_external_article/,
    fields: ['external_id'],
  },
  { pattern: /^vehicle_notices_external_ref_key$/, fields: ['external_ref'] },
  {
    pattern: /^vehicles_(tenant_id_)?vin(_normalized)?_key$/,
    fields: ['vin'],
  },
  {
    pattern: /^vendors_tenant_id_account_number/,
    fields: ['account_number'],
  },
  {
    pattern: /^labor_(operations|packages|price_groups)_(tenant_id_)?code_key$/,
    fields: ['code'],
  },
  {
    pattern: /^storage_locations_.*code/,
    fields: ['location_code', 'bin_code'],
  },
  {
    pattern: /^labor_operations_fixed_price_net_check$/,
    fields: ['fixed_price_net'],
  },
  {
    pattern: /^catalog_item_monthly_history_month_check$/,
    fields: ['month'],
  },
  {
    pattern: /_valid_(range|interval)_check$/,
    fields: ['valid_to'],
  },
  { pattern: /_brand_id_fkey$/, fields: ['make', 'brand'] },
  { pattern: /_vehicle_id_fkey$/, fields: ['vehicle_external_id'] },
  {
    pattern: /_customer_id_fkey$/,
    fields: ['customer_external_id', 'owner_customer_external_id'],
  },
  {
    pattern: /_vendor_id_fkey$/,
    fields: ['vendor_external_id', 'seller_vendor_external_id'],
  },
  { pattern: /_site_id_fkey$/, fields: ['site_code'] },
];

const KIND_ERRORS: Readonly<
  Record<ConstraintKind, { code: string; message: string }>
> = {
  unique: {
    code: IMPORT_ERROR_CODES.DUPLICATE_VALUE,
    message: 'Value already used by another record',
  },
  foreign_key: {
    code: IMPORT_ERROR_CODES.REFERENCE_INVALID,
    message: 'A linked record is missing or still in use',
  },
  check: {
    code: IMPORT_ERROR_CODES.VALUE_NOT_ALLOWED,
    message: 'A value is not allowed',
  },
};

/** Codes a database constraint gives a row. */
export const CONSTRAINT_ROW_ERROR_CODES: readonly string[] = [
  ...Object.values(KIND_ERRORS).map((entry) => entry.code),
  IMPORT_ERROR_CODES.BRAND_CONFLICT,
];

/**
 * The row error of a constraint violation. Nothing of the database error goes into it: no names, no values of this
 * or another record. `mapping` is the job's field mapping; a field it does not map is not named.
 */
export function constraintRowError(
  error: unknown,
  mapping: Prisma.JsonValue | undefined,
): { code: string; message: string; field?: string } | undefined {
  const violation = readConstraintViolation(error);
  if (!violation) return undefined;
  const { constraint } = violation;
  const rule = constraint
    ? FIELD_RULES.find((entry) => entry.pattern.test(constraint))
    : undefined;
  const base = KIND_ERRORS[violation.kind];
  const field = rule?.fields.find(
    (key) => mapping && typeof mapping === 'object' && key in mapping,
  );
  return {
    ...(rule?.code
      ? {
          code: rule.code,
          message: 'Brand already exists under a different spelling',
        }
      : base),
    ...(field ? { field } : {}),
  };
}
