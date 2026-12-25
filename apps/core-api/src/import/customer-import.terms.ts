import {
  CustomerBlockLevel,
  CustomerPaymentMode,
  CustomerSalutation,
  type Prisma,
} from '@prisma/client';
import { isSingleLineText } from '../notifications/email/header-text.js';
import { CANONICAL_ROW_ISSUE_CODES, cell } from './canonical-csv-cell.util.js';
import type { ImportJobOptions, ImportRowIssue } from './import.types.js';

/** Salutation, block and payment terms of a customer row; only supplied cells are present. */
export type CustomerTermsFields = {
  salutation?: CustomerSalutation;
  title?: string;
  title_suffix?: string;
  letter_salutation?: string;
  block_level?: CustomerBlockLevel;
  block_reason?: string;
  payment_terms_days?: number;
  payment_terms_text?: string;
  payment_mode?: CustomerPaymentMode;
  credit_limit?: number;
};

// The same bounds as the customer form, so an imported record can be saved again.
const TEXT_LIMITS = [
  ['title', 60, true],
  ['title_suffix', 60, true],
  ['letter_salutation', 200, true],
  ['payment_terms_text', 1000, false],
] as const;
const BLOCK_REASON_MAX = 500;
const PAYMENT_TERMS_MAX_DAYS = 365;

const BLOCK_RANK: Record<CustomerBlockLevel, number> = {
  NONE: 0,
  INVOICING: 1,
  ALL: 2,
};

function invalid(field: string, message: string): ImportRowIssue {
  return { code: CANONICAL_ROW_ISSUE_CODES.VALUE_INVALID, message, field };
}

function readEnum<T extends string>(
  raw: string,
  allowed: Record<string, T>,
  field: string,
  issues: ImportRowIssue[],
): T | undefined {
  if (!raw) {
    return undefined;
  }
  const value = Object.values(allowed).find(
    (entry) => entry === raw.toUpperCase(),
  );
  if (!value) {
    issues.push(
      invalid(
        field,
        `${field} must be one of ${Object.values(allowed).join(', ')}`,
      ),
    );
  }
  return value;
}

function readText(
  raw: string,
  field: string,
  max: number,
  singleLine: boolean,
  issues: ImportRowIssue[],
): string | undefined {
  if (!raw) {
    return undefined;
  }
  if (raw.length > max || (singleLine && !isSingleLineText(raw))) {
    issues.push(invalid(field, `${field} is too long or contains line breaks`));
    return undefined;
  }
  return raw;
}

function readPaymentDays(
  raw: string,
  issues: ImportRowIssue[],
): number | undefined {
  if (!raw) {
    return undefined;
  }
  if (!/^\d+$/.test(raw) || Number(raw) > PAYMENT_TERMS_MAX_DAYS) {
    issues.push(
      invalid(
        'payment_terms_days',
        `payment_terms_days must be a whole number from 0 to ${PAYMENT_TERMS_MAX_DAYS}`,
      ),
    );
    return undefined;
  }
  return Number(raw);
}

/** Gross amount with up to two decimals, comma or point. */
function readCreditLimit(
  raw: string,
  issues: ImportRowIssue[],
): number | undefined {
  if (!raw) {
    return undefined;
  }
  if (!/^\d{1,10}([.,]\d{1,2})?$/.test(raw)) {
    issues.push(
      invalid('credit_limit', 'credit_limit must be an amount such as 2000,00'),
    );
    return undefined;
  }
  return Number(raw.replace(',', '.'));
}

/** AUT-4520: without the columns a new customer takes the company setting. */
function readPaymentFields(
  record: Record<string, string>,
  mapping: Record<string, string>,
  issues: ImportRowIssue[],
): Pick<CustomerTermsFields, 'payment_mode' | 'credit_limit'> {
  const mode = readEnum(
    cell(record, mapping, 'payment_mode'),
    CustomerPaymentMode,
    'payment_mode',
    issues,
  );
  const limit = readCreditLimit(cell(record, mapping, 'credit_limit'), issues);
  return {
    ...(mode ? { payment_mode: mode } : {}),
    ...(limit === undefined ? {} : { credit_limit: limit }),
  };
}

/** A block needs a reason; a reason without a block is named as not imported. */
function readBlockFields(
  record: Record<string, string>,
  mapping: Record<string, string>,
  issues: ImportRowIssue[],
  warnings: ImportRowIssue[],
): Pick<CustomerTermsFields, 'block_level' | 'block_reason'> {
  const levelRaw = cell(record, mapping, 'block_level');
  const level = readEnum(levelRaw, CustomerBlockLevel, 'block_level', issues);
  const reason = readText(
    cell(record, mapping, 'block_reason'),
    'block_reason',
    BLOCK_REASON_MAX,
    false,
    issues,
  );
  const blocks = level !== undefined && level !== CustomerBlockLevel.NONE;
  if (blocks && !cell(record, mapping, 'block_reason')) {
    issues.push({
      code: CANONICAL_ROW_ISSUE_CODES.VALUE_REQUIRED,
      message: `block_reason is required for block_level ${level}`,
      field: 'block_reason',
    });
  }
  if (reason && !blocks) {
    warnings.push({
      code: 'IMPORT_COLUMN_NOT_IMPORTED',
      message: 'block_reason is not imported without a block_level',
      params: { columns: mapping.block_reason },
    });
  }
  return {
    ...(level ? { block_level: level } : {}),
    ...(reason && blocks ? { block_reason: reason } : {}),
  };
}

export function readCustomerTermsFields(
  record: Record<string, string>,
  mapping: Record<string, string>,
  issues: ImportRowIssue[],
  warnings: ImportRowIssue[],
): CustomerTermsFields {
  const fields: CustomerTermsFields = {
    ...readBlockFields(record, mapping, issues, warnings),
    ...readPaymentFields(record, mapping, issues),
  };
  const salutation = readEnum(
    cell(record, mapping, 'salutation'),
    CustomerSalutation,
    'salutation',
    issues,
  );
  if (salutation) {
    fields.salutation = salutation;
  }
  for (const [field, max, singleLine] of TEXT_LIMITS) {
    const value = readText(
      cell(record, mapping, field),
      field,
      max,
      singleLine,
      issues,
    );
    if (value) {
      fields[field] = value;
    }
  }
  const days = readPaymentDays(
    cell(record, mapping, 'payment_terms_days'),
    issues,
  );
  if (days !== undefined) {
    fields.payment_terms_days = days;
  }
  return fields;
}

type StoredBlock = {
  block_level?: unknown;
  block_reason?: unknown;
};

function levelOf(value: unknown): CustomerBlockLevel {
  return (value as CustomerBlockLevel | null | undefined) ?? 'NONE';
}

/** True when the row names a lower block than the stored one, which an import never applies. */
export function keepsStoredBlock(
  existing: StoredBlock,
  payload: Record<string, unknown>,
): boolean {
  return (
    Boolean(payload.block_level) &&
    BLOCK_RANK[levelOf(payload.block_level)] <
      BLOCK_RANK[levelOf(existing.block_level)]
  );
}

/**
 * The block change of an update. An import sets or raises a block and never lowers or removes one.
 * With fill_empty_only an existing block stays; only its missing reason is filled.
 */
export function planBlockUpdate(
  existing: StoredBlock,
  payload: Record<string, unknown>,
  options: ImportJobOptions,
): Pick<Prisma.CustomerUpdateInput, 'block_level' | 'block_reason'> {
  const level = levelOf(payload.block_level);
  const current = levelOf(existing.block_level);
  const reason = payload.block_reason as string | undefined;
  if (level === 'NONE' || keepsStoredBlock(existing, payload)) {
    return {};
  }
  if (options.fill_empty_only && current !== 'NONE') {
    return level === current && !existing.block_reason && reason
      ? { block_reason: reason }
      : {};
  }
  return {
    ...(level !== current ? { block_level: level } : {}),
    ...(reason && reason !== existing.block_reason
      ? { block_reason: reason }
      : {}),
  };
}
