import { createHash } from 'node:crypto';
import { ImportRowAction } from '@prisma/client';
import {
  cell,
  duplicateExternalIdIssue,
  errorRow,
  invalidIssue,
  requiredIssue,
} from './canonical-csv-cell.util.js';
import { recordsEqual } from './customer-import.logic.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportRowIssue,
} from './import.types.js';

export type NormalizedVendorRow = {
  external_id: string;
  name: string;
  account_number: string;
  email: string;
  is_placeholder_email: boolean;
  address_street: string | null;
  address_zip: string | null;
  address_city: string | null;
  address_country: string | null;
  brand_ids: number[];
  supported_brands: string[];
};

export type VendorSnapshot = {
  name: string;
  account_number: string;
  email: string;
  address_street: string | null;
  address_zip: string | null;
  address_city: string | null;
  address_country: string | null;
  brand_ids: number[];
};

export type VendorMatchContext = {
  mappingByExternalId: Map<string, string>;
  vendorByAccountNumber: Map<string, string>;
  vendorByEmail: Map<string, string>;
  vendorById: Map<string, VendorSnapshot>;
  brandByName: Map<string, { id: number; name: string }>;
  externalIdSeenInFile: Map<string, number>;
  accountNumberSeenInFile: Map<string, number>;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COUNTRY_PATTERN = /^[A-Z]{2}$/;

export function buildVendorPlaceholderEmail(
  sourceSystem: string,
  externalId: string,
): string {
  const digest = createHash('sha256')
    .update(`${sourceSystem}\n${externalId}`, 'utf8')
    .digest('hex');
  return `migration-${digest}@example.invalid`;
}

function parseSupportedBrands(
  raw: string,
  brandByName: Map<string, { id: number; name: string }>,
  issues: ImportRowIssue[],
): { brandIds: number[]; brandNames: string[] } {
  if (!raw) {
    return { brandIds: [], brandNames: [] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    issues.push({
      code: IMPORT_ERROR_CODES.INVALID_SUPPORTED_BRANDS,
      message: 'supported_brands must be a JSON array of brand names',
      field: 'supported_brands',
    });
    return { brandIds: [], brandNames: [] };
  }
  if (!Array.isArray(parsed)) {
    issues.push({
      code: IMPORT_ERROR_CODES.INVALID_SUPPORTED_BRANDS,
      message: 'supported_brands must be a JSON array of brand names',
      field: 'supported_brands',
    });
    return { brandIds: [], brandNames: [] };
  }

  const brandIds: number[] = [];
  const brandNames: string[] = [];
  const seenIds = new Set<number>();

  for (const entry of parsed) {
    if (typeof entry !== 'string' || !entry.trim()) {
      issues.push({
        code: IMPORT_ERROR_CODES.INVALID_SUPPORTED_BRANDS,
        message: 'supported_brands entries must be non-empty strings',
        field: 'supported_brands',
      });
      continue;
    }
    const trimmed = entry.trim();
    const resolved = brandByName.get(trimmed.toLowerCase());
    if (!resolved) {
      issues.push({
        code: IMPORT_ERROR_CODES.UNKNOWN_BRAND,
        message: `Unknown brand '${trimmed}' in supported_brands`,
        field: 'supported_brands',
      });
      continue;
    }
    if (!seenIds.has(resolved.id)) {
      seenIds.add(resolved.id);
      brandIds.push(resolved.id);
      brandNames.push(resolved.name);
    }
  }

  return { brandIds, brandNames };
}

function resolveVendorEmail(
  rawEmail: string,
  sourceSystem: string,
  externalId: string,
  issues: ImportRowIssue[],
  warnings: ImportRowIssue[],
): { email: string; isPlaceholder: boolean } {
  if (!rawEmail) {
    const placeholder = buildVendorPlaceholderEmail(sourceSystem, externalId);
    warnings.push({
      code: IMPORT_ERROR_CODES.VENDOR_PLACEHOLDER_EMAIL,
      message: 'Missing email replaced by placeholder address',
      field: 'email',
    });
    return { email: placeholder, isPlaceholder: true };
  }
  const normalized = rawEmail.toLowerCase();
  if (!EMAIL_PATTERN.test(normalized)) {
    issues.push(invalidIssue('email', 'Invalid email address format'));
    return { email: normalized, isPlaceholder: false };
  }
  return { email: normalized, isPlaceholder: false };
}

export function normalizeVendorRow(
  record: Record<string, string>,
  mapping: Record<string, string>,
  sourceSystem: string,
  context: Pick<VendorMatchContext, 'brandByName'>,
): {
  row: NormalizedVendorRow | null;
  issues: ImportRowIssue[];
  warnings: ImportRowIssue[];
} {
  const issues: ImportRowIssue[] = [];
  const warnings: ImportRowIssue[] = [];

  const externalId = cell(record, mapping, 'external_id');
  if (!externalId) {
    issues.push(requiredIssue('external_id'));
  }

  const name = cell(record, mapping, 'name');
  if (!name) {
    issues.push({
      code: IMPORT_ERROR_CODES.VENDOR_NAME_REQUIRED,
      message: 'Vendor name is required',
      field: 'name',
    });
  }

  const accountNumber = cell(record, mapping, 'account_number');
  if (!accountNumber) {
    issues.push({
      code: IMPORT_ERROR_CODES.VENDOR_ACCOUNT_NUMBER_REQUIRED,
      message: 'Vendor account_number is required',
      field: 'account_number',
    });
  }

  const rawEmail = cell(record, mapping, 'email');
  const { email, isPlaceholder } = resolveVendorEmail(
    rawEmail,
    sourceSystem,
    externalId,
    issues,
    warnings,
  );

  const addressStreet = cell(record, mapping, 'address_street') || null;
  const addressZip = cell(record, mapping, 'address_zip') || null;
  const addressCity = cell(record, mapping, 'address_city') || null;
  const addressCountry =
    cell(record, mapping, 'address_country').toUpperCase() || null;

  if (addressCountry && !COUNTRY_PATTERN.test(addressCountry)) {
    issues.push(
      invalidIssue(
        'address_country',
        'address_country must be an ISO 3166-1 alpha-2 code',
      ),
    );
  }

  const { brandIds, brandNames } = parseSupportedBrands(
    cell(record, mapping, 'supported_brands'),
    context.brandByName,
    issues,
  );

  if (issues.length > 0) {
    return { row: null, issues, warnings };
  }

  return {
    row: {
      external_id: externalId,
      name,
      account_number: accountNumber,
      email,
      is_placeholder_email: isPlaceholder,
      address_street: addressStreet,
      address_zip: addressZip,
      address_city: addressCity,
      address_country: addressCountry,
      brand_ids: brandIds,
      supported_brands: brandNames,
    },
    issues: [],
    warnings,
  };
}

function buildVendorPayload(row: NormalizedVendorRow): Record<string, unknown> {
  return {
    external_id: row.external_id,
    name: row.name,
    account_number: row.account_number,
    email: row.email,
    is_placeholder_email: row.is_placeholder_email,
    address_street: row.address_street,
    address_zip: row.address_zip,
    address_city: row.address_city,
    address_country: row.address_country,
    brand_ids: row.brand_ids,
    supported_brands: row.supported_brands,
  };
}

function areVendorRecordsEqual(
  existing: VendorSnapshot,
  row: NormalizedVendorRow,
  fillEmptyOnly: boolean,
): boolean {
  const comparableExisting: Record<string, unknown> = {
    name: existing.name,
    account_number: existing.account_number,
    email: existing.email,
    address_street: existing.address_street,
    address_zip: existing.address_zip,
    address_city: existing.address_city,
    address_country: existing.address_country,
  };
  const comparableDesired: Record<string, unknown> = {
    name: row.name,
    account_number: row.account_number,
    email: row.email,
    address_street: row.address_street,
    address_zip: row.address_zip,
    address_city: row.address_city,
    address_country: row.address_country,
  };
  if (!recordsEqual(comparableExisting, comparableDesired, fillEmptyOnly)) {
    return false;
  }

  const existingBrands = [...existing.brand_ids].sort((a, b) => a - b);
  const desiredBrands = [...row.brand_ids].sort((a, b) => a - b);
  if (fillEmptyOnly && existingBrands.length > 0) {
    return true;
  }
  return (
    existingBrands.length === desiredBrands.length &&
    existingBrands.every((id, index) => id === desiredBrands[index])
  );
}

function resolveExistingVendorId(
  row: NormalizedVendorRow,
  context: VendorMatchContext,
): { entityId: string | null; conflictError: ImportRowIssue | null } {
  const candidates: Array<{ field: string; id: string | null }> = [
    {
      field: 'external_id',
      id: context.mappingByExternalId.get(row.external_id) ?? null,
    },
    {
      field: 'account_number',
      id: context.vendorByAccountNumber.get(row.account_number) ?? null,
    },
    {
      field: 'email',
      id: !row.is_placeholder_email
        ? (context.vendorByEmail.get(row.email.toLowerCase()) ?? null)
        : null,
    },
  ];
  const matched = candidates.filter(
    (c): c is { field: string; id: string } => c.id !== null,
  );
  if (matched.length === 0) {
    return { entityId: null, conflictError: null };
  }
  const firstId = matched[0].id;
  const conflict = matched.find((c) => c.id !== firstId);
  if (conflict) {
    return {
      entityId: null,
      conflictError: {
        code: IMPORT_ERROR_CODES.NATURAL_KEY_CONFLICT,
        message: `${matched[0].field} and ${conflict.field} match different vendors`,
        field: conflict.field,
      },
    };
  }
  return { entityId: firstId, conflictError: null };
}

export function planVendorDryRunRow(
  rowNo: number,
  row: NormalizedVendorRow,
  context: VendorMatchContext,
  options: ImportJobOptions,
  warnings: ImportRowIssue[],
): DryRunRowResult {
  const dupExt = duplicateExternalIdIssue(
    context.externalIdSeenInFile,
    row.external_id,
    rowNo,
  );
  if (dupExt) {
    return errorRow(rowNo, row.external_id, [dupExt], warnings);
  }

  const priorAccountRow = context.accountNumberSeenInFile.get(
    row.account_number,
  );
  if (priorAccountRow !== undefined && priorAccountRow !== rowNo) {
    return errorRow(
      rowNo,
      row.external_id,
      [
        {
          code: IMPORT_ERROR_CODES.DUPLICATE_ACCOUNT_NUMBER_IN_FILE,
          message: `Duplicate account_number in file (first seen on row ${priorAccountRow})`,
          field: 'account_number',
        },
      ],
      warnings,
    );
  }
  context.accountNumberSeenInFile.set(row.account_number, rowNo);

  const { entityId, conflictError } = resolveExistingVendorId(row, context);
  if (conflictError) {
    return errorRow(rowNo, row.external_id, [conflictError], warnings);
  }

  const payload = buildVendorPayload(row);
  if (!entityId) {
    return {
      row_no: rowNo,
      external_id: row.external_id,
      action: ImportRowAction.CREATE,
      entity_id: null,
      errors: [],
      warnings,
      normalized: payload,
    };
  }

  const existing = context.vendorById.get(entityId);
  if (!options.update_existing) {
    if (existing && !areVendorRecordsEqual(existing, row, false)) {
      warnings.push({
        code: 'IMPORT_EXISTING_NOT_UPDATED',
        message: 'Existing vendor matched but update_existing is false',
      });
    }
    return {
      row_no: rowNo,
      external_id: row.external_id,
      action: ImportRowAction.SKIP,
      entity_id: entityId,
      errors: [],
      warnings,
      normalized: payload,
    };
  }

  if (
    existing &&
    areVendorRecordsEqual(existing, row, options.fill_empty_only === true)
  ) {
    return {
      row_no: rowNo,
      external_id: row.external_id,
      action: ImportRowAction.SKIP,
      entity_id: entityId,
      errors: [],
      warnings,
      normalized: payload,
    };
  }

  return {
    row_no: rowNo,
    external_id: row.external_id,
    action: ImportRowAction.UPDATE,
    entity_id: entityId,
    errors: [],
    warnings,
    normalized: payload,
  };
}
