import type {
  AccountingExportBlockerCode,
  AccountingExportDocumentKind,
} from './accounting-export.types.js';

export const ACCOUNTING_EXPORT_DOCUMENT_KINDS = [
  'INVOICE',
  'CREDIT_NOTE',
  'CREDIT_NOTE_REVERSAL',
  'STOCK_ADJUSTMENT',
  'PURCHASE_INVOICE',
  'VENDOR_CREDIT_NOTE',
  'WRITE_OFF',
  'VEHICLE_PURCHASE',
  'VEHICLE_PURCHASE_OFFSET',
] as const satisfies readonly AccountingExportDocumentKind[];

export const ACCOUNTING_EXPORT_BLOCKER_CODES = [
  'LEGACY_DOCUMENT_UNSUPPORTED',
  'UNSUPPORTED_EXPORT_TAX_MODE',
  'UNSUPPORTED_EXPORT_COUNTRY',
  'EXPORT_PROFILE_COUNTRY_MISMATCH',
  'ACCOUNTING_MAPPING_INCOMPLETE',
  'ROUNDING_ACCOUNT_MISSING',
  'MISSING_OWNERSHIP_EVIDENCE',
  'CANCELLED_DOCUMENT',
  'INACTIVE_SITE_BLOCKED',
  'MISSING_CREDITOR_ACCOUNT',
  'MISSING_LEGAL_ENTITY',
  'PURCHASE_NUMBER_UNWRITABLE',
  'EXPORT_AMOUNT_UNWRITABLE',
  'PURCHASE_PROFILE_UNSUPPORTED',
  'PURCHASE_TAX_RATE_UNSUPPORTED',
  'PURCHASE_EXPORT_TAX_KEY_MISSING',
  'PURCHASE_THIRD_COUNTRY_ACCOUNT_MISSING',
  'TRADE_IN_ACCOUNT_MISSING',
  'VEHICLE_STOCK_ACCOUNT_MISSING',
  'VEHICLE_SELLER_ACCOUNT_MISSING',
  'PURCHASE_RATED_LINE_NOT_EXPORTABLE',
] as const satisfies readonly AccountingExportBlockerCode[];

// Compile-time guard: a code added to the union in accounting-export.types.ts
// must also be listed above, or this record needs a value and the build fails.
export const UNLISTED_BLOCKER_CODES: Record<
  Exclude<
    AccountingExportBlockerCode,
    (typeof ACCOUNTING_EXPORT_BLOCKER_CODES)[number]
  >,
  never
> = {};
