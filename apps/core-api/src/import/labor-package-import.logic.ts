import { ImportRowAction } from '@prisma/client';
import {
  cell,
  duplicateExternalIdIssue,
  invalidIssue,
  optionalDay,
  parseIsoDay,
  requiredIssue,
} from './canonical-csv-cell.util.js';
import { recordsEqual } from './customer-import.logic.js';
import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportRowIssue,
} from './import.types.js';
import { parseGermanNumber } from './number-parse.util.js';

/** The two canonical files of one LABOR_PACKAGE import: package versions, then their items. */
export type LaborPackageFileKind = 'VERSION' | 'ITEM';

/** Items carry the parent column; every other mapping is the versions file. */
export function laborPackageFileKind(
  mapping: Record<string, string>,
): LaborPackageFileKind {
  return mapping.package_version_external_id ? 'ITEM' : 'VERSION';
}

export type NormalizedPackageVersion = {
  kind: 'VERSION';
  external_id: string;
  code: string;
  name: string;
  make: string | null;
  description: string | null;
  is_active: boolean | null;
  version: number;
  valid_from: string;
  valid_to: string | null;
  fixed_price_net: number | null;
  fit_model: string | null;
  fit_year_from: number | null;
  fit_year_to: number | null;
};

export type NormalizedPackageItem = {
  kind: 'ITEM';
  external_id: string;
  package_version_external_id: string;
  line_no: number;
  type: 'LABOR' | 'PART' | 'TEXT';
  labor_operation_external_id: string | null;
  part_external_id: string | null;
  description: string | null;
  quantity: number;
  unit_price: number | null;
};

const MAX_INT = 2_147_483_647;
const TRUE_VALUES = new Set(['true', '1', 'yes', 'ja', 'y', 'j']);
const FALSE_VALUES = new Set(['false', '0', 'no', 'nein', 'n']);

function parsePositiveInt(raw: string, max = MAX_INT): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return value >= 1 && value <= max ? value : null;
}

function parseMoney(raw: string): number | null {
  const value = parseGermanNumber(raw);
  if (value === null || value < 0 || value > 99_999_999.99) return null;
  return Math.abs(value * 100 - Math.round(value * 100)) < 1e-6 ? value : null;
}

function parseQuantity(raw: string): number | null {
  const value = parseGermanNumber(raw);
  if (value === null || value < 0 || value > 99_999) return null;
  return Math.abs(value * 1000 - Math.round(value * 1000)) < 1e-6
    ? value
    : null;
}

function parseBool(raw: string): boolean | null | undefined {
  if (!raw) return null;
  const key = raw.toLowerCase();
  if (TRUE_VALUES.has(key)) return true;
  return FALSE_VALUES.has(key) ? false : undefined;
}

function optionalYear(raw: string, field: string, issues: ImportRowIssue[]) {
  if (!raw) return null;
  const year = parsePositiveInt(raw, 2200);
  if (year === null || year < 1900) {
    issues.push(invalidIssue(field, `${field} must be a year`));
    return null;
  }
  return year;
}

function nullable(value: string): string | null {
  return value === '' ? null : value;
}

type Getter = (field: string) => string;

function normalizeValidity(get: Getter, issues: ImportRowIssue[]) {
  const validFrom = parseIsoDay(get('valid_from'));
  if (validFrom === null) {
    issues.push(
      invalidIssue('valid_from', 'valid_from must be a YYYY-MM-DD date'),
    );
  }
  const validTo = optionalDay(get('valid_to'), 'valid_to', issues);
  if (validFrom && validTo && validTo < validFrom) {
    issues.push(
      invalidIssue('valid_to', 'valid_to must not be before valid_from'),
    );
  }
  return { validFrom, validTo };
}

function normalizePrice(priceRaw: string, issues: ImportRowIssue[]) {
  const price = priceRaw ? parseMoney(priceRaw) : null;
  if (priceRaw && price === null) {
    issues.push(
      invalidIssue(
        'fixed_price_net',
        'fixed_price_net must be an amount with 2 decimals',
      ),
    );
  }
  return price;
}

function normalizeFitment(get: Getter, issues: ImportRowIssue[]) {
  const make = nullable(get('make'));
  const fitModel = nullable(get('fitment_model'));
  if (fitModel && !make) {
    issues.push(invalidIssue('fitment_model', 'fitment_model needs a make'));
  }
  const yearFrom = optionalYear(
    get('fitment_year_from'),
    'fitment_year_from',
    issues,
  );
  const yearTo = optionalYear(
    get('fitment_year_to'),
    'fitment_year_to',
    issues,
  );
  if (yearFrom && yearTo && yearFrom > yearTo) {
    issues.push(
      invalidIssue(
        'fitment_year_to',
        'fitment_year_from must not be after fitment_year_to',
      ),
    );
  }
  return { make, fitModel, yearFrom, yearTo };
}

export function normalizePackageVersionRow(
  record: Record<string, string>,
  mapping: Record<string, string>,
): { row: NormalizedPackageVersion | null; issues: ImportRowIssue[] } {
  const issues: ImportRowIssue[] = [];
  const get = (field: string) => cell(record, mapping, field);
  for (const field of ['external_id', 'code', 'name']) {
    if (!get(field)) issues.push(requiredIssue(field));
  }
  const version = parsePositiveInt(get('version'));
  if (version === null) {
    issues.push(
      invalidIssue('version', 'version must be an integer of 1 or more'),
    );
  }
  const { validFrom, validTo } = normalizeValidity(get, issues);
  const price = normalizePrice(get('fixed_price_net'), issues);
  const isActive = parseBool(get('is_active'));
  if (isActive === undefined) {
    issues.push(invalidIssue('is_active', 'is_active must be true or false'));
  }
  const { make, fitModel, yearFrom, yearTo } = normalizeFitment(get, issues);
  if (
    issues.length > 0 ||
    version === null ||
    validFrom === null ||
    isActive === undefined
  ) {
    return { row: null, issues };
  }
  return {
    row: {
      kind: 'VERSION',
      external_id: get('external_id'),
      code: get('code'),
      name: get('name'),
      make,
      description: nullable(get('description')),
      is_active: isActive,
      version,
      valid_from: validFrom,
      valid_to: validTo,
      fixed_price_net: price,
      fit_model: fitModel,
      fit_year_from: yearFrom,
      fit_year_to: yearTo,
    },
    issues,
  };
}

const ITEM_TYPES = new Set(['LABOR', 'PART', 'TEXT']);

function textItemIssues(
  hasRef: string,
  description: string,
  quantity: number | null,
  priceRaw: string,
): ImportRowIssue[] {
  const issues: ImportRowIssue[] = [];
  if (hasRef)
    issues.push(invalidIssue('type', 'TEXT takes no operation or part'));
  if (!description) issues.push(requiredIssue('description'));
  if (quantity !== 0) {
    issues.push(invalidIssue('quantity', 'TEXT quantity must be 0.000'));
  }
  if (priceRaw) {
    issues.push(invalidIssue('unit_price', 'TEXT takes no unit_price'));
  }
  return issues;
}

function referenceIssue(
  type: string,
  op: string,
  part: string,
): ImportRowIssue | null {
  if (type === 'LABOR' && (!op || part)) {
    return invalidIssue(
      'labor_operation_external_id',
      'LABOR needs only labor_operation_external_id',
    );
  }
  if (type === 'PART' && (!part || op)) {
    return invalidIssue('part_external_id', 'PART needs only part_external_id');
  }
  return null;
}

function itemRefIssues(
  type: string,
  op: string,
  part: string,
  description: string,
  quantity: number | null,
  priceRaw: string,
): ImportRowIssue[] {
  const issues: ImportRowIssue[] = [];
  const reference = referenceIssue(type, op, part);
  if (reference) issues.push(reference);
  if (type === 'TEXT') {
    issues.push(...textItemIssues(op || part, description, quantity, priceRaw));
  } else if (quantity !== null && quantity <= 0) {
    issues.push(invalidIssue('quantity', 'quantity must be above 0'));
  }
  return issues;
}

export function normalizePackageItemRow(
  record: Record<string, string>,
  mapping: Record<string, string>,
): { row: NormalizedPackageItem | null; issues: ImportRowIssue[] } {
  const issues: ImportRowIssue[] = [];
  const get = (field: string) => cell(record, mapping, field);
  for (const field of ['external_id', 'package_version_external_id']) {
    if (!get(field)) issues.push(requiredIssue(field));
  }
  const lineNo = parsePositiveInt(get('line_no'));
  if (lineNo === null)
    issues.push(
      invalidIssue('line_no', 'line_no must be an integer of 1 or more'),
    );
  const type = get('type').toUpperCase();
  if (!ITEM_TYPES.has(type))
    issues.push(invalidIssue('type', 'type must be LABOR, PART or TEXT'));
  const quantity = parseQuantity(get('quantity'));
  if (quantity === null)
    issues.push(
      invalidIssue('quantity', 'quantity must be a number with 3 decimals'),
    );
  const priceRaw = get('unit_price');
  const price = priceRaw ? parseMoney(priceRaw) : null;
  if (priceRaw && price === null)
    issues.push(
      invalidIssue(
        'unit_price',
        'unit_price must be an amount with 2 decimals',
      ),
    );
  if (ITEM_TYPES.has(type)) {
    issues.push(
      ...itemRefIssues(
        type,
        get('labor_operation_external_id'),
        get('part_external_id'),
        get('description'),
        quantity,
        priceRaw,
      ),
    );
  }
  if (issues.length > 0 || lineNo === null || quantity === null) {
    return { row: null, issues };
  }
  return {
    row: {
      kind: 'ITEM',
      external_id: get('external_id'),
      package_version_external_id: get('package_version_external_id'),
      line_no: lineNo,
      type: type as NormalizedPackageItem['type'],
      labor_operation_external_id: nullable(get('labor_operation_external_id')),
      part_external_id: nullable(get('part_external_id')),
      description: nullable(get('description')),
      quantity,
      unit_price: price,
    },
    issues,
  };
}

export type PackageWindow = {
  version: number;
  valid_from: string;
  valid_to: string | null;
};

export type LaborPackageMatchContext = {
  /** external id -> entity id (versions), `item:<id>` -> entity id (items). */
  mappingByExternalId: Map<string, string>;
  versionByKey: Map<string, string>;
  versionById: Map<string, Record<string, unknown>>;
  windowsByCode: Map<string, PackageWindow[]>;
  itemByKey: Map<string, string>;
  itemById: Map<string, Record<string, unknown>>;
  operationByExternalId: Map<string, string>;
  partByExternalId: Map<string, string>;
  externalIdSeenInFile: Map<string, number>;
  versionKeySeenInFile: Map<string, number>;
  itemKeySeenInFile: Map<string, number>;
  windowsInFile: Map<string, PackageWindow[]>;
};

export const versionKey = (code: string, version: number) =>
  `${code.toLowerCase()}#${version}`;
export const itemKey = (versionId: string, lineNo: number) =>
  `${versionId}#${lineNo}`;

const failed = (
  rowNo: number,
  externalId: string,
  issue: ImportRowIssue,
): DryRunRowResult => ({
  row_no: rowNo,
  external_id: externalId,
  action: ImportRowAction.ERROR,
  entity_id: null,
  errors: [issue],
  warnings: [],
  normalized: null,
});

function overlapIssue(
  windows: PackageWindow[],
  own: PackageWindow,
): ImportRowIssue | null {
  const end = (w: PackageWindow) => w.valid_to ?? '9999-12-31';
  const clash = windows.find(
    (w) =>
      w.version !== own.version &&
      w.valid_from <= end(own) &&
      own.valid_from <= end(w),
  );
  return clash
    ? {
        code: 'IMPORT_PACKAGE_VERSION_OVERLAP',
        message: `Validity overlaps version ${clash.version} of this package`,
        field: 'valid_from',
      }
    : null;
}

/** Payload keys that exist on the stored row, so an unchanged replay is a SKIP. */
export const VERSION_COMPARE_KEYS = [
  'name',
  'make',
  'description',
  'is_active',
  'valid_from',
  'valid_to',
  'fixed_price_net',
  'fit_model',
  'fit_year_from',
  'fit_year_to',
] as const;
export const ITEM_COMPARE_KEYS = [
  'type',
  'description',
  'quantity',
  'unit_price',
  'labor_operation_id',
  'catalog_item_id',
] as const;

function planExisting(
  rowNo: number,
  externalId: string,
  entityId: string,
  payload: Record<string, unknown>,
  stored: Record<string, unknown> | undefined,
  options: ImportJobOptions,
  keys: readonly string[],
): DryRunRowResult {
  const comparable = Object.fromEntries(
    Object.entries(payload).filter(
      ([k]) => keys.includes(k) && !(k === 'is_active' && payload[k] === null),
    ),
  );
  const unchanged =
    !stored ||
    recordsEqual(stored, comparable, options.fill_empty_only === true);
  const warnings: ImportRowIssue[] =
    !options.update_existing && !unchanged
      ? [
          {
            code: 'IMPORT_EXISTING_NOT_UPDATED',
            message: 'Existing row matched but update_existing is false',
          },
        ]
      : [];
  return {
    row_no: rowNo,
    external_id: externalId,
    action:
      !options.update_existing || unchanged
        ? ImportRowAction.SKIP
        : ImportRowAction.UPDATE,
    entity_id: entityId,
    errors: [],
    warnings,
    normalized: payload,
  };
}

function created(
  rowNo: number,
  externalId: string,
  payload: Record<string, unknown>,
): DryRunRowResult {
  return {
    row_no: rowNo,
    external_id: externalId,
    action: ImportRowAction.CREATE,
    entity_id: null,
    errors: [],
    warnings: [],
    normalized: payload,
  };
}

export function planPackageVersionRow(
  rowNo: number,
  row: NormalizedPackageVersion,
  ctx: LaborPackageMatchContext,
  options: ImportJobOptions,
): DryRunRowResult {
  const duplicate = duplicateExternalIdIssue(
    ctx.externalIdSeenInFile,
    row.external_id,
    rowNo,
  );
  if (duplicate) return failed(rowNo, row.external_id, duplicate);
  const key = versionKey(row.code, row.version);
  const first = ctx.versionKeySeenInFile.get(key);
  ctx.versionKeySeenInFile.set(key, first ?? rowNo);
  if (first !== undefined) {
    return failed(rowNo, row.external_id, {
      code: 'IMPORT_DUPLICATE_CODE_IN_FILE',
      message: `Duplicate code and version in file (first seen on row ${first})`,
      field: 'version',
    });
  }
  const own: PackageWindow = {
    version: row.version,
    valid_from: row.valid_from,
    valid_to: row.valid_to,
  };
  const codeKey = row.code.toLowerCase();
  const clash = overlapIssue(
    [
      ...(ctx.windowsByCode.get(codeKey) ?? []),
      ...(ctx.windowsInFile.get(codeKey) ?? []),
    ],
    own,
  );
  if (clash) return failed(rowNo, row.external_id, clash);
  ctx.windowsInFile.set(codeKey, [
    ...(ctx.windowsInFile.get(codeKey) ?? []),
    own,
  ]);

  const mappingId = ctx.mappingByExternalId.get(row.external_id) ?? null;
  const keyId = ctx.versionByKey.get(key) ?? null;
  if (mappingId && keyId && mappingId !== keyId) {
    return failed(rowNo, row.external_id, {
      code: 'IMPORT_NATURAL_KEY_CONFLICT',
      message:
        'external_id mapping and existing code/version refer to different versions',
      field: 'version',
    });
  }
  const payload: Record<string, unknown> = { ...row };
  const entityId = mappingId ?? keyId;
  return entityId
    ? planExisting(
        rowNo,
        row.external_id,
        entityId,
        payload,
        ctx.versionById.get(entityId),
        options,
        VERSION_COMPARE_KEYS,
      )
    : created(rowNo, row.external_id, payload);
}

export function planPackageItemRow(
  rowNo: number,
  row: NormalizedPackageItem,
  ctx: LaborPackageMatchContext,
  options: ImportJobOptions,
): DryRunRowResult {
  const duplicate = duplicateExternalIdIssue(
    ctx.externalIdSeenInFile,
    row.external_id,
    rowNo,
  );
  if (duplicate) return failed(rowNo, row.external_id, duplicate);
  const versionId = ctx.mappingByExternalId.get(
    row.package_version_external_id,
  );
  if (!versionId) {
    return failed(rowNo, row.external_id, {
      code: 'IMPORT_UNKNOWN_PACKAGE_VERSION',
      message: 'package_version_external_id is not an imported package version',
      field: 'package_version_external_id',
    });
  }
  const key = itemKey(versionId, row.line_no);
  const first = ctx.itemKeySeenInFile.get(key);
  ctx.itemKeySeenInFile.set(key, first ?? rowNo);
  if (first !== undefined) {
    return failed(rowNo, row.external_id, {
      code: 'IMPORT_DUPLICATE_CODE_IN_FILE',
      message: `Duplicate line_no for the version in file (first seen on row ${first})`,
      field: 'line_no',
    });
  }
  const refs = resolveItemRefs(row, ctx);
  if (refs.issue) return failed(rowNo, row.external_id, refs.issue);

  const payload: Record<string, unknown> = {
    ...row,
    version_id: versionId,
    labor_operation_id: refs.operationId,
    catalog_item_id: refs.partId,
  };
  const mappingId =
    ctx.mappingByExternalId.get(`item:${row.external_id}`) ?? null;
  const keyId = ctx.itemByKey.get(key) ?? null;
  if (mappingId && keyId && mappingId !== keyId) {
    return failed(rowNo, row.external_id, {
      code: 'IMPORT_NATURAL_KEY_CONFLICT',
      message:
        'external_id mapping and existing line_no refer to different items',
      field: 'line_no',
    });
  }
  const entityId = mappingId ?? keyId;
  return entityId
    ? planExisting(
        rowNo,
        row.external_id,
        entityId,
        payload,
        ctx.itemById.get(entityId),
        options,
        ITEM_COMPARE_KEYS,
      )
    : created(rowNo, row.external_id, payload);
}

function resolveItemRefs(
  row: NormalizedPackageItem,
  ctx: LaborPackageMatchContext,
): {
  operationId: string | null;
  partId: string | null;
  issue: ImportRowIssue | null;
} {
  if (row.type === 'LABOR') {
    const id =
      ctx.operationByExternalId.get(row.labor_operation_external_id ?? '') ??
      null;
    return {
      operationId: id,
      partId: null,
      issue: id
        ? null
        : {
            code: 'IMPORT_UNKNOWN_LABOR_OPERATION',
            message:
              'labor_operation_external_id is not an imported labor operation',
            field: 'labor_operation_external_id',
          },
    };
  }
  if (row.type === 'PART') {
    const id = ctx.partByExternalId.get(row.part_external_id ?? '') ?? null;
    return {
      operationId: null,
      partId: id,
      issue: id
        ? null
        : {
            code: 'IMPORT_UNKNOWN_PART',
            message: 'part_external_id is not an imported part',
            field: 'part_external_id',
          },
    };
  }
  return { operationId: null, partId: null, issue: null };
}
