import { ImportRowAction } from '@prisma/client';
import {
  cell,
  duplicateExternalIdIssue,
  errorRow,
  invalidIssue,
  requiredIssue,
} from './canonical-csv-cell.util.js';
import { recordsEqual } from './customer-import.logic.js';
import { normalizeImportCountry } from './import-german-values.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportRowIssue,
} from './import.types.js';
import {
  resolveVendorEmailHolder,
  vendorEmailInUseWarning,
  vendorEmailMatch,
  vendorNameChange,
  type VendorEmailHolder,
} from './vendor-import.email-match.js';

export type NormalizedVendorRow = {
  external_id: string;
  name: string;
  account_number: string;
  email: string | null;
  address_street: string | null;
  address_zip: string | null;
  address_city: string | null;
  address_country: string | null;
  brand_ids: number[];
  supported_brands: string[];
};

export type VendorSnapshot = {
  name: string;
  account_number: string | null;
  email: string | null;
  address_street: string | null;
  address_zip: string | null;
  address_city: string | null;
  address_country: string | null;
  brand_ids: number[];
};

export type VendorMatchContext = {
  mappingByExternalId: Map<string, string>;
  vendorByAccountNumber: Map<string, string>;
  vendorsByEmail: Map<string, VendorEmailHolder[]>;
  vendorById: Map<string, VendorSnapshot>;
  /** Stored vendors that a row of this file already targets. */
  claimedVendorIds: Set<string>;
  brandByName: Map<string, { id: number; name: string }>;
  externalIdSeenInFile: Map<string, number>;
  accountNumberSeenInFile: Map<string, number>;
};

/** Account numbers compare like the unique index: trimmed and case-insensitive. */
export function vendorAccountKey(accountNumber: string): string {
  return accountNumber.trim().toUpperCase();
}

/**
 * Claims the vendors that rows name by supplier or account number, before any row is planned:
 * an e-mail-only row must not update such a vendor silently, whatever the row order.
 */
export function claimNumberedVendors(
  records: ReadonlyArray<Record<string, string>>,
  mapping: Record<string, string>,
  context: VendorMatchContext,
): void {
  for (const record of records) {
    const ids = [
      context.mappingByExternalId.get(cell(record, mapping, 'external_id')),
      context.vendorByAccountNumber.get(
        vendorAccountKey(cell(record, mapping, 'account_number')),
      ),
    ];
    for (const id of ids) {
      if (id) context.claimedVendorIds.add(id);
    }
  }
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COUNTRY_PATTERN = /^[A-Z]{2}$/;

/** "VW, Audi" or the JSON array of canonical files; null when the JSON is broken. */
function readBrandEntries(raw: string): unknown[] | null {
  if (!raw.startsWith('[')) {
    return raw
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function parseSupportedBrands(
  raw: string,
  brandByName: Map<string, { id: number; name: string }>,
  issues: ImportRowIssue[],
): { brandIds: number[]; brandNames: string[] } {
  if (!raw) {
    return { brandIds: [], brandNames: [] };
  }
  const parsed = readBrandEntries(raw);
  if (parsed === null) {
    issues.push({
      code: IMPORT_ERROR_CODES.INVALID_SUPPORTED_BRANDS,
      message: 'supported_brands must be a comma-separated list of brand names',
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
  issues: ImportRowIssue[],
): string | null {
  if (!rawEmail) {
    return null;
  }
  const normalized = rawEmail.toLowerCase();
  if (!EMAIL_PATTERN.test(normalized)) {
    issues.push(invalidIssue('email', 'Invalid email address format'));
  }
  return normalized;
}

export function normalizeVendorRow(
  record: Record<string, string>,
  mapping: Record<string, string>,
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
  const email = resolveVendorEmail(rawEmail, issues);

  const addressStreet = cell(record, mapping, 'address_street') || null;
  const addressZip = cell(record, mapping, 'address_zip') || null;
  const addressCity = cell(record, mapping, 'address_city') || null;
  const addressCountry =
    normalizeImportCountry(
      cell(record, mapping, 'address_country'),
    ).toUpperCase() || null;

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
  const desired: Record<string, unknown> = {
    name: row.name,
    account_number: row.account_number,
    email: row.email,
    address_street: row.address_street,
    address_zip: row.address_zip,
    address_city: row.address_city,
    address_country: row.address_country,
  };
  // Blank cells never overwrite, so they are no difference either.
  const filled = Object.fromEntries(
    Object.entries(desired).filter(([, value]) => value !== null),
  );
  if (!recordsEqual(existing, filled, fillEmptyOnly)) {
    return false;
  }

  // An empty brand list keeps the stored brands.
  if (row.brand_ids.length === 0) {
    return true;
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

type VendorResolution = {
  entityId: string | null;
  conflictError: ImportRowIssue | null;
  /** Set when only the e-mail matches and the row needs a choice. */
  emailHolder: VendorEmailHolder | null;
};

function resolveExistingVendorId(
  row: NormalizedVendorRow,
  context: VendorMatchContext,
): VendorResolution {
  const candidates: Array<{ field: string; id: string | null }> = [
    {
      field: 'external_id',
      id: context.mappingByExternalId.get(row.external_id) ?? null,
    },
    {
      field: 'account_number',
      id:
        context.vendorByAccountNumber.get(
          vendorAccountKey(row.account_number),
        ) ?? null,
    },
  ];
  const matched = candidates.filter(
    (c): c is { field: string; id: string } => c.id !== null,
  );
  if (matched.length === 0) {
    const holders = row.email
      ? context.vendorsByEmail.get(row.email.toLowerCase())
      : undefined;
    const byEmail = resolveVendorEmailHolder(
      row.name,
      holders ?? [],
      context.claimedVendorIds,
    );
    return {
      entityId: byEmail.entityId,
      conflictError: null,
      emailHolder: byEmail.holder,
    };
  }
  const firstId = matched[0].id;
  const conflict = matched.find((c) => c.id !== firstId);
  if (conflict) {
    return {
      entityId: null,
      emailHolder: null,
      conflictError: {
        code: IMPORT_ERROR_CODES.NATURAL_KEY_CONFLICT,
        message: `${matched[0].field} and ${conflict.field} match different vendors`,
        field: conflict.field,
      },
    };
  }
  return { entityId: firstId, conflictError: null, emailHolder: null };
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

  const { entityId, conflictError, emailHolder } = resolveExistingVendorId(
    row,
    context,
  );
  if (conflictError) {
    return errorRow(rowNo, row.external_id, [conflictError], warnings);
  }

  const payload = buildVendorPayload(row);
  if (emailHolder && row.email) {
    warnings.push(vendorEmailInUseWarning());
    Object.assign(payload, {
      email_match: vendorEmailMatch(emailHolder, row.email),
      ...vendorNameChange(emailHolder.name, row.name),
    });
  }
  if (entityId) {
    context.claimedVendorIds.add(entityId);
    // Connects the rows of one vendor across background dry-run batches.
    Object.assign(payload, { target_vendor_id: entityId });
  }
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
    normalized: {
      ...payload,
      ...(options.fill_empty_only === true
        ? {}
        : vendorNameChange(existing?.name, row.name)),
    },
  };
}
