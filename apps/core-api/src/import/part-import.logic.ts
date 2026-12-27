import { ImportRowAction } from '@prisma/client';
import { skuKey } from '../inventory/catalog-item-sku.js';
import { isInventoryUnit } from '../inventory/inventory-unit.js';
import {
  cell,
  duplicateExternalIdIssue,
  errorRow,
  requiredIssue,
} from './canonical-csv-cell.util.js';
import { recordsEqual } from './customer-import.logic.js';
import {
  CATALOG_ITEM_NAME_MAX_LENGTH,
  CATALOG_ITEM_SKU_MAX_LENGTH,
} from '../inventory/dto/inventory-item-text.js';
import {
  isSameImportUnit,
  normalizeImportUnit,
  parseImportAmount,
} from './import-german-values.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import { assessImportPrices } from './import-price-check.js';
import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportRowIssue,
} from './import.types.js';
import { fitsUnitPrice } from '../common/utils/unit-price.js';

export type PartCatalogSnapshot = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  cost_price: number | null;
  retail_price: number;
  ean: string | null;
  brand_id: number | null;
  revenue_group_id: number | null;
  source_system: string | null;
  external_article_id: string | null;
  superseded_by_id: string | null;
  specs: Record<string, unknown> | null;
};

export type PartMatchContext = {
  mappingByExternalId: Map<string, string>;
  itemBySku: Map<string, string>;
  itemByEan: Map<string, string>;
  itemById: Map<string, PartCatalogSnapshot>;
  brandByName: Map<string, { id: number; name: string }>;
  revenueGroupByCode: Map<
    string,
    { id: number; name: string; account_number: string }
  >;
  vendorIdByExternalId: Map<string, string>;
  /** Existing DB supersession edges (catalogItemId -> supersededByCatalogItemId). */
  supersededByIdInDb: Map<string, string>;
};

export type NormalizedPartRow = {
  external_id: string;
  sku: string;
  name: string;
  unit: string;
  cost_price: number | null;
  retail_price: number;
  ean: string | null;
  brand_id: number | null;
  revenue_group_id: number | null;
  source_system: string;
  external_article_id: string;
  vendor_external_id: string | null;
  vendor_id: string | null;
  vendor_part_no: string | null;
  superseded_by_external_id: string | null;
  core_charge_net: number;
  is_core_part: boolean;
};

/** At most 2 decimals and 9.999.999,99, the same cap as the REST price DTOs (AUT-2495). */
const MAX_MONEY = 9_999_999.99;
const EAN_LENGTHS = new Set([8, 12, 13, 14]);

export function isValidGs1Ean(ean: string): boolean {
  if (!/^\d+$/.test(ean) || !EAN_LENGTHS.has(ean.length)) {
    return false;
  }
  const digits = ean.split('').map(Number);
  const checkDigit = digits[digits.length - 1];
  let sum = 0;
  for (let i = digits.length - 2, pos = 1; i >= 0; i -= 1, pos += 1) {
    sum += digits[i] * (pos % 2 === 1 ? 3 : 1);
  }
  const expected = (10 - (sum % 10)) % 10;
  return checkDigit === expected;
}

function parseOptionalMoney(
  raw: string,
  field: string,
  code: string,
  issues: ImportRowIssue[],
): number | null {
  if (!raw) {
    return null;
  }
  const amount = parseImportAmount(raw);
  if (amount === null || amount > MAX_MONEY) {
    issues.push({
      code,
      message: `${field} must be a non-negative net amount`,
      field,
    });
    return null;
  }
  return Math.round(amount * 100) / 100;
}

/** The purchase price keeps up to 4 decimals; more is an error, not rounded (AUT-3264). */
function parseOptionalUnitCost(
  raw: string,
  issues: ImportRowIssue[],
): number | null {
  if (!raw) return null;
  const amount = parseImportAmount(raw);
  if (amount === null || amount > MAX_MONEY || !fitsUnitPrice(amount)) {
    issues.push({
      code:
        amount !== null && amount <= MAX_MONEY
          ? IMPORT_ERROR_CODES.COST_PRICE_TOO_PRECISE
          : IMPORT_ERROR_CODES.INVALID_COST_PRICE,
      message: 'cost_price must be a non-negative net amount, 4 decimals max',
      field: 'cost_price',
    });
    return null;
  }
  return amount;
}

function parseOptionalBoolean(
  raw: string,
  field: string,
  defaultValue: boolean,
  issues: ImportRowIssue[],
): boolean {
  if (!raw) {
    return defaultValue;
  }
  const token = raw.trim().toLowerCase();
  if (token === 'true' || token === 'yes' || token === 'ja') {
    return true;
  }
  if (token === 'false' || token === 'no' || token === 'nein') {
    return false;
  }
  issues.push({
    code: IMPORT_ERROR_CODES.INVALID_BOOLEAN,
    message: `${field} must be true or false`,
    field,
  });
  return defaultValue;
}

function resolveOptionalBrand(
  make: string,
  context: Pick<PartMatchContext, 'brandByName'>,
  issues: ImportRowIssue[],
): number | null {
  if (!make) {
    return null;
  }
  const resolved = context.brandByName.get(make.trim().toLowerCase());
  if (!resolved) {
    issues.push({
      code: IMPORT_ERROR_CODES.UNKNOWN_BRAND,
      message: `Unknown brand '${make}'`,
      field: 'make',
    });
    return null;
  }
  return resolved.id;
}

function resolveOptionalRevenueGroup(
  code: string,
  context: Pick<PartMatchContext, 'revenueGroupByCode'>,
  issues: ImportRowIssue[],
): number | null {
  if (!code) {
    return null;
  }
  const resolved =
    context.revenueGroupByCode.get(code) ??
    context.revenueGroupByCode.get(code.toLowerCase());
  if (!resolved) {
    issues.push({
      code: IMPORT_ERROR_CODES.UNKNOWN_REVENUE_GROUP,
      message: `Unknown revenue_group_code '${code}'`,
      field: 'revenue_group_code',
    });
    return null;
  }
  return resolved.id;
}

function resolveOptionalVendor(
  vendorExternalId: string,
  vendorPartNo: string,
  context: Pick<PartMatchContext, 'vendorIdByExternalId'>,
  issues: ImportRowIssue[],
  warnings: ImportRowIssue[],
): { vendorId: string | null; vendorPartNo: string | null } {
  if (!vendorExternalId) {
    if (vendorPartNo) {
      issues.push({
        code: IMPORT_ERROR_CODES.VENDOR_PART_NO_WITHOUT_VENDOR,
        message: 'vendor_part_no requires vendor_external_id',
        field: 'vendor_part_no',
      });
    }
    return { vendorId: null, vendorPartNo: null };
  }
  const vendorId = context.vendorIdByExternalId.get(vendorExternalId) ?? null;
  if (!vendorId) {
    warnings.push({
      code: IMPORT_ERROR_CODES.UNKNOWN_VENDOR,
      message: `Unknown vendor_external_id '${vendorExternalId}'; VendorArticle skipped`,
      field: 'vendor_external_id',
    });
    return { vendorId: null, vendorPartNo: null };
  }
  return { vendorId, vendorPartNo: vendorPartNo || null };
}

/** A unit outside the catalog list is imported as written, but reported. */
function unknownUnitWarnings(unit: string): ImportRowIssue[] {
  if (!unit || isInventoryUnit(unit)) return [];
  return [
    {
      code: IMPORT_ERROR_CODES.UNKNOWN_UNIT,
      message: `Unknown unit '${unit}'`,
      field: 'unit',
    },
  ];
}

function readRequiredPartStrings(
  record: Record<string, string>,
  mapping: Record<string, string>,
  issues: ImportRowIssue[],
) {
  const externalId = cell(record, mapping, 'external_id');
  if (!externalId) issues.push(requiredIssue('external_id'));

  const sku = cell(record, mapping, 'sku');
  if (!sku) {
    issues.push({
      code: IMPORT_ERROR_CODES.SKU_REQUIRED,
      message: 'sku is required',
      field: 'sku',
    });
  } else if (sku.length > CATALOG_ITEM_SKU_MAX_LENGTH) {
    issues.push({
      code: IMPORT_ERROR_CODES.SKU_TOO_LONG,
      message: `sku must be at most ${CATALOG_ITEM_SKU_MAX_LENGTH} characters`,
      field: 'sku',
    });
  }

  const name = cell(record, mapping, 'name');
  if (!name) {
    issues.push({
      code: IMPORT_ERROR_CODES.PART_NAME_REQUIRED,
      message: 'name is required',
      field: 'name',
    });
  } else if (name.length > CATALOG_ITEM_NAME_MAX_LENGTH) {
    issues.push({
      code: IMPORT_ERROR_CODES.PART_NAME_TOO_LONG,
      message: `name must be at most ${CATALOG_ITEM_NAME_MAX_LENGTH} characters`,
      field: 'name',
    });
  }

  const unit = normalizeImportUnit(cell(record, mapping, 'unit'));
  if (!unit) {
    issues.push({
      code: IMPORT_ERROR_CODES.UNIT_REQUIRED,
      message: 'unit is required',
      field: 'unit',
    });
  }

  return { externalId, sku, name, unit };
}

function readPartPricesAndEan(
  record: Record<string, string>,
  mapping: Record<string, string>,
  issues: ImportRowIssue[],
) {
  const costPrice = parseOptionalUnitCost(
    cell(record, mapping, 'cost_price'),
    issues,
  );

  const rawRetail = cell(record, mapping, 'retail_price');
  let retailPrice: number | null = null;
  if (!rawRetail) {
    issues.push({
      code: IMPORT_ERROR_CODES.INVALID_RETAIL_PRICE,
      message: 'retail_price is required',
      field: 'retail_price',
    });
  } else {
    retailPrice = parseOptionalMoney(
      rawRetail,
      'retail_price',
      IMPORT_ERROR_CODES.INVALID_RETAIL_PRICE,
      issues,
    );
  }

  const ean = cell(record, mapping, 'ean') || null;
  if (ean && !isValidGs1Ean(ean)) {
    issues.push({
      code: IMPORT_ERROR_CODES.INVALID_EAN,
      message: 'ean must be a valid 8/12/13/14-digit GS1 code',
      field: 'ean',
    });
  }

  return { costPrice, retailPrice, ean };
}

export function normalizePartRow(
  record: Record<string, string>,
  mapping: Record<string, string>,
  sourceSystem: string,
  context: Pick<
    PartMatchContext,
    'brandByName' | 'revenueGroupByCode' | 'vendorIdByExternalId'
  >,
): {
  row: NormalizedPartRow | null;
  issues: ImportRowIssue[];
  warnings: ImportRowIssue[];
} {
  const issues: ImportRowIssue[] = [];
  const warnings: ImportRowIssue[] = [];

  const { externalId, sku, name, unit } = readRequiredPartStrings(
    record,
    mapping,
    issues,
  );
  warnings.push(...unknownUnitWarnings(unit));
  const { costPrice, retailPrice, ean } = readPartPricesAndEan(
    record,
    mapping,
    issues,
  );
  const brandId = resolveOptionalBrand(
    cell(record, mapping, 'make'),
    context,
    issues,
  );
  const revenueGroupId = resolveOptionalRevenueGroup(
    cell(record, mapping, 'revenue_group_code'),
    context,
    issues,
  );

  const vendorExt = cell(record, mapping, 'vendor_external_id');
  const { vendorId, vendorPartNo } = resolveOptionalVendor(
    vendorExt,
    cell(record, mapping, 'vendor_part_no'),
    context,
    issues,
    warnings,
  );

  const coreChargeNet =
    parseOptionalMoney(
      cell(record, mapping, 'core_charge_net'),
      'core_charge_net',
      IMPORT_ERROR_CODES.INVALID_COST_PRICE,
      issues,
    ) ?? 0;
  const isCorePart = parseOptionalBoolean(
    cell(record, mapping, 'is_core_part'),
    'is_core_part',
    false,
    issues,
  );

  if (isCorePart || coreChargeNet > 0) {
    warnings.push({
      code: IMPORT_ERROR_CODES.CORE_PART_PENDING_TAX_REVIEW,
      message:
        'Core/deposit part stored as attribute only; tax/invoice handling is pending review',
      field: isCorePart ? 'is_core_part' : 'core_charge_net',
    });
  }

  if (issues.length > 0 || retailPrice === null) {
    return { row: null, issues, warnings };
  }

  return {
    row: {
      external_id: externalId,
      sku,
      name,
      unit,
      cost_price: costPrice,
      retail_price: retailPrice,
      ean,
      brand_id: brandId,
      revenue_group_id: revenueGroupId,
      source_system: sourceSystem,
      external_article_id: externalId,
      vendor_external_id: vendorExt || null,
      vendor_id: vendorId,
      vendor_part_no: vendorPartNo,
      superseded_by_external_id:
        cell(record, mapping, 'superseded_by_external_id') || null,
      core_charge_net: coreChargeNet,
      is_core_part: isCorePart,
    },
    issues: [],
    warnings,
  };
}

function buildPartPayload(row: NormalizedPartRow): Record<string, unknown> {
  return {
    external_id: row.external_id,
    sku: row.sku,
    name: row.name,
    unit: row.unit,
    cost_price: row.cost_price,
    retail_price: row.retail_price,
    ean: row.ean,
    brand_id: row.brand_id,
    revenue_group_id: row.revenue_group_id,
    source_system: row.source_system,
    external_article_id: row.external_article_id,
    vendor_external_id: row.vendor_external_id,
    vendor_id: row.vendor_id,
    vendor_part_no: row.vendor_part_no,
    superseded_by_external_id: row.superseded_by_external_id,
    core_charge_net: row.core_charge_net,
    is_core_part: row.is_core_part,
  };
}

function resolveExistingPartId(
  row: NormalizedPartRow,
  context: PartMatchContext,
): { entityId: string | null; conflict: ImportRowIssue | null } {
  const candidates: Array<{ field: string; id: string | null }> = [
    {
      field: 'external_id',
      id: context.mappingByExternalId.get(row.external_id) ?? null,
    },
    { field: 'sku', id: context.itemBySku.get(skuKey(row.sku)) ?? null },
    {
      field: 'ean',
      id: row.ean ? (context.itemByEan.get(row.ean) ?? null) : null,
    },
  ];
  const matched = candidates.filter(
    (c): c is { field: string; id: string } => c.id !== null,
  );
  if (matched.length === 0) {
    return { entityId: null, conflict: null };
  }
  const firstId = matched[0].id;
  const conflict = matched.find((c) => c.id !== firstId);
  if (conflict) {
    return {
      entityId: null,
      conflict: {
        code: IMPORT_ERROR_CODES.NATURAL_KEY_CONFLICT,
        message: `${matched[0].field} and ${conflict.field} match different catalog items`,
        field: conflict.field,
      },
    };
  }
  return { entityId: firstId, conflict: null };
}

function isPartRecordEqual(
  existing: PartCatalogSnapshot,
  row: NormalizedPartRow,
  fillEmptyOnly: boolean,
): boolean {
  const comparableExisting: Record<string, unknown> = {
    sku: existing.sku,
    name: existing.name,
    unit: isSameImportUnit(existing.unit, row.unit) ? row.unit : existing.unit,
    cost_price: existing.cost_price,
    retail_price: existing.retail_price,
    ean: existing.ean,
    brand_id: existing.brand_id,
    revenue_group_id: existing.revenue_group_id,
  };
  const comparableDesired: Record<string, unknown> = {
    sku: row.sku,
    name: row.name,
    unit: row.unit,
    cost_price: row.cost_price,
    retail_price: row.retail_price,
    ean: row.ean,
    brand_id: row.brand_id,
    revenue_group_id: row.revenue_group_id,
  };
  if (!recordsEqual(comparableExisting, comparableDesired, fillEmptyOnly)) {
    return false;
  }
  const existingSpecs = existing.specs ?? {};
  const existingCore = existingSpecs.is_core_part === true;
  const existingCharge =
    typeof existingSpecs.core_charge_net === 'number'
      ? existingSpecs.core_charge_net
      : 0;
  if (fillEmptyOnly) {
    const specs = existing.specs;
    const coreAbsent = specs == null || !('is_core_part' in specs);
    const chargeAbsent =
      specs == null ||
      !('core_charge_net' in specs) ||
      specs.core_charge_net == null;
    return !(
      (coreAbsent && row.is_core_part) ||
      (chargeAbsent && row.core_charge_net > 0)
    );
  }
  return (
    existingCore === row.is_core_part && existingCharge === row.core_charge_net
  );
}

type PlannedPrices = { cost: number | null; retail: number };

/**
 * The prices an update would leave on the item, or null when it changes neither. Blank
 * values never overwrite, and fill_empty_only keeps a filled price.
 */
function changedPartPrices(
  existing: PartCatalogSnapshot,
  row: NormalizedPartRow,
  fillEmptyOnly: boolean,
): PlannedPrices | null {
  const keepCost = fillEmptyOnly && existing.cost_price !== null;
  const cost = keepCost
    ? existing.cost_price
    : (row.cost_price ?? existing.cost_price);
  const retail = fillEmptyOnly ? existing.retail_price : row.retail_price;
  return cost === existing.cost_price && retail === existing.retail_price
    ? null
    : { cost, retail };
}

/** A CREATE or UPDATE result with the price warnings for what it would write. */
function writtenPartResult(
  entry: { rowNo: number; warnings: ImportRowIssue[] },
  externalId: string,
  entityId: string | null,
  payload: Record<string, unknown>,
  prices: PlannedPrices | null,
): DryRunRowResult {
  const assessment = assessImportPrices(
    prices?.cost ?? null,
    prices?.retail ?? 0,
  );
  return {
    row_no: entry.rowNo,
    external_id: externalId,
    action: entityId ? ImportRowAction.UPDATE : ImportRowAction.CREATE,
    entity_id: entityId,
    errors: [],
    warnings: [...entry.warnings, ...assessment.warnings],
    normalized: { ...payload, price_check: assessment.check },
  };
}

function addExistingSupersessionEdges(
  nextByExtId: Map<string, string>,
  context: PartMatchContext,
): void {
  const extByEntityId = new Map<string, string>();
  for (const [externalId, entityId] of context.mappingByExternalId) {
    extByEntityId.set(entityId, externalId);
  }
  for (const [sourceId, targetId] of context.supersededByIdInDb) {
    const sourceExt = extByEntityId.get(sourceId);
    const targetExt = extByEntityId.get(targetId);
    if (!sourceExt || !targetExt || nextByExtId.has(sourceExt)) {
      continue;
    }
    nextByExtId.set(sourceExt, targetExt);
  }
}

function hasSupersessionCycle(
  startExtId: string,
  nextByExtId: Map<string, string>,
): boolean {
  const visited = new Set<string>([startExtId]);
  let cursor = nextByExtId.get(startExtId);
  while (cursor) {
    if (visited.has(cursor)) {
      return true;
    }
    visited.add(cursor);
    cursor = nextByExtId.get(cursor);
  }
  return false;
}

function detectSupersessionIssues(
  validRows: Array<{ rowNo: number; row: NormalizedPartRow }>,
  context: PartMatchContext,
): Map<number, ImportRowIssue> {
  const issuesByRowNo = new Map<number, ImportRowIssue>();
  const validExtIds = new Set(validRows.map((r) => r.row.external_id));
  const nextByExtId = new Map<string, string>();

  for (const { rowNo, row } of validRows) {
    const target = row.superseded_by_external_id;
    if (!target) continue;
    if (target === row.external_id) {
      issuesByRowNo.set(rowNo, {
        code: IMPORT_ERROR_CODES.SUPERSESSION_CYCLE,
        message: 'Part cannot supersede itself',
        field: 'superseded_by_external_id',
      });
      continue;
    }
    if (!validExtIds.has(target) && !context.mappingByExternalId.has(target)) {
      issuesByRowNo.set(rowNo, {
        code: IMPORT_ERROR_CODES.UNKNOWN_SUPERSESSION_TARGET,
        message: `Unknown superseded_by_external_id '${target}'`,
        field: 'superseded_by_external_id',
      });
      continue;
    }
    nextByExtId.set(row.external_id, target);
  }
  addExistingSupersessionEdges(nextByExtId, context);

  for (const { rowNo, row } of validRows) {
    if (
      !issuesByRowNo.has(rowNo) &&
      row.superseded_by_external_id &&
      hasSupersessionCycle(row.external_id, nextByExtId)
    ) {
      issuesByRowNo.set(rowNo, {
        code: IMPORT_ERROR_CODES.SUPERSESSION_CYCLE,
        message: 'Supersession chain forms a cycle',
        field: 'superseded_by_external_id',
      });
    }
  }

  return issuesByRowNo;
}

export function planPartDryRunRows(
  records: Record<string, string>[],
  mapping: Record<string, string>,
  sourceSystem: string,
  options: ImportJobOptions,
  context: PartMatchContext,
  rowNos?: number[],
): DryRunRowResult[] {
  const extSeen = new Map<string, number>();
  const skuSeen = new Map<string, number>();
  const preliminary: Array<{
    rowNo: number;
    row?: NormalizedPartRow;
    warnings: ImportRowIssue[];
    result?: DryRunRowResult;
  }> = [];

  for (let i = 0; i < records.length; i += 1) {
    const rowNo = rowNos?.[i] ?? i + 1;
    const record = records[i];
    const normalized = normalizePartRow(record, mapping, sourceSystem, context);
    if (!normalized.row) {
      const extId = cell(record, mapping, 'external_id') || null;
      preliminary.push({
        rowNo,
        warnings: normalized.warnings,
        result: errorRow(rowNo, extId, normalized.issues, normalized.warnings),
      });
      continue;
    }
    const row = normalized.row;
    const dupExt = duplicateExternalIdIssue(extSeen, row.external_id, rowNo);
    if (dupExt) {
      preliminary.push({
        rowNo,
        warnings: normalized.warnings,
        result: errorRow(rowNo, row.external_id, [dupExt], normalized.warnings),
      });
      continue;
    }
    const priorSku = skuSeen.get(skuKey(row.sku));
    if (priorSku !== undefined && priorSku !== rowNo) {
      preliminary.push({
        rowNo,
        warnings: normalized.warnings,
        result: errorRow(
          rowNo,
          row.external_id,
          [
            {
              code: IMPORT_ERROR_CODES.DUPLICATE_SKU_IN_FILE,
              message: `Duplicate sku in file (first seen on row ${priorSku})`,
              field: 'sku',
            },
          ],
          normalized.warnings,
        ),
      });
      continue;
    }
    skuSeen.set(skuKey(row.sku), rowNo);
    preliminary.push({ rowNo, row, warnings: normalized.warnings });
  }

  const validRows = preliminary.filter(
    (
      p,
    ): p is {
      rowNo: number;
      row: NormalizedPartRow;
      warnings: ImportRowIssue[];
    } => Boolean(p.row),
  );
  const supersessionIssues = detectSupersessionIssues(validRows, context);

  return preliminary.map((entry) => {
    if (entry.result) {
      return entry.result;
    }
    const row = entry.row!;
    const supIssue = supersessionIssues.get(entry.rowNo);
    if (supIssue) {
      return errorRow(entry.rowNo, row.external_id, [supIssue], entry.warnings);
    }

    const { entityId, conflict } = resolveExistingPartId(row, context);
    if (conflict) {
      return errorRow(entry.rowNo, row.external_id, [conflict], entry.warnings);
    }

    const payload = buildPartPayload(row);
    if (!entityId) {
      return writtenPartResult(entry, row.external_id, null, payload, {
        cost: row.cost_price,
        retail: row.retail_price,
      });
    }

    const existing = context.itemById.get(entityId);
    if (!options.update_existing) {
      if (existing && !isPartRecordEqual(existing, row, false)) {
        entry.warnings.push({
          code: 'IMPORT_EXISTING_NOT_UPDATED',
          message: 'Existing part matched but update_existing is false',
        });
      }
      return {
        row_no: entry.rowNo,
        external_id: row.external_id,
        action: ImportRowAction.SKIP,
        entity_id: entityId,
        errors: [],
        warnings: entry.warnings,
        normalized: payload,
      };
    }

    if (
      existing &&
      isPartRecordEqual(existing, row, options.fill_empty_only === true)
    ) {
      return {
        row_no: entry.rowNo,
        external_id: row.external_id,
        action: ImportRowAction.SKIP,
        entity_id: entityId,
        errors: [],
        warnings: entry.warnings,
        normalized: payload,
      };
    }

    const prices = existing
      ? changedPartPrices(existing, row, options.fill_empty_only === true)
      : { cost: row.cost_price, retail: row.retail_price };
    return writtenPartResult(entry, row.external_id, entityId, payload, prices);
  });
}
