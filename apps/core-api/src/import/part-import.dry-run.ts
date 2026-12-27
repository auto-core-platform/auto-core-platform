import { ImportEntityType, ImportRowAction } from '@prisma/client';
import { skuKey } from '../inventory/catalog-item-sku.js';
import {
  CATALOG_ITEM_UNIT_LOCKED,
  findUnitLockedItemIds,
} from '../inventory/catalog-item-unit-lock.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { cell, errorRow } from './canonical-csv-cell.util.js';
import type { ParsedCsv } from './csv-parse.util.js';
import {
  dryRunImportGroupTooLargeRow,
  oversizedRowNosFromParsedCsv,
} from './import-dry-run-group-limit.js';
import { planParsedCsvRowsWithBudget } from './import-dry-run-plan-budget.js';
import { isSameImportUnit } from './import-german-values.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type { DryRunRowResult, ImportJobOptions } from './import.types.js';
import {
  planPartDryRunRows,
  type PartCatalogSnapshot,
  type PartMatchContext,
} from './part-import.logic.js';
import { indexBrandsForImport } from './vendor-import.dry-run.js';

function indexPartItems(
  items: Array<{
    id: string;
    sku: string;
    name: string;
    unit: string;
    cost_price: unknown;
    retail_price: unknown;
    ean: string | null;
    brand_id: number | null;
    revenue_group_id: number | null;
    source_system: string | null;
    external_article_id: string | null;
    superseded_by_id: string | null;
    specs: unknown;
  }>,
) {
  const itemBySku = new Map<string, string>();
  const itemByEan = new Map<string, string>();
  const itemById = new Map<string, PartCatalogSnapshot>();
  const supersededByIdInDb = new Map<string, string>();

  for (const item of items) {
    itemBySku.set(skuKey(item.sku), item.id);
    if (item.ean?.trim()) itemByEan.set(item.ean.trim(), item.id);
    if (item.superseded_by_id)
      supersededByIdInDb.set(item.id, item.superseded_by_id);
    itemById.set(item.id, {
      id: item.id,
      sku: item.sku,
      name: item.name,
      unit: item.unit,
      cost_price: item.cost_price != null ? Number(item.cost_price) : null,
      retail_price: Number(item.retail_price),
      ean: item.ean,
      brand_id: item.brand_id,
      revenue_group_id: item.revenue_group_id,
      source_system: item.source_system,
      external_article_id: item.external_article_id,
      superseded_by_id: item.superseded_by_id,
      specs:
        item.specs &&
        typeof item.specs === 'object' &&
        !Array.isArray(item.specs)
          ? (item.specs as Record<string, unknown>)
          : null,
    });
  }
  return { itemBySku, itemByEan, itemById, supersededByIdInDb };
}

function indexRevenueGroups(
  revenueGroups: Array<{ id: number; name: string; account_number: string }>,
) {
  const map = new Map<
    string,
    { id: number; name: string; account_number: string }
  >();
  for (const rg of revenueGroups) {
    map.set(rg.account_number.trim(), rg);
    map.set(rg.account_number.trim().toLowerCase(), rg);
    map.set(rg.name.trim(), rg);
    map.set(rg.name.trim().toLowerCase(), rg);
  }
  return map;
}

async function loadPartMatchContext(
  prisma: PrismaService,
  tenantId: string,
  sourceSystem: string,
): Promise<PartMatchContext> {
  const [partMappings, vendorMappings, items, brands, revenueGroups] =
    await Promise.all([
      prisma.externalIdMapping.findMany({
        where: {
          tenant_id: tenantId,
          entity_type: ImportEntityType.PART,
          source_system: sourceSystem,
        },
      }),
      prisma.externalIdMapping.findMany({
        where: {
          tenant_id: tenantId,
          entity_type: ImportEntityType.VENDOR,
          source_system: sourceSystem,
        },
      }),
      prisma.catalogItem.findMany({
        where: { tenant_id: tenantId },
        select: {
          id: true,
          sku: true,
          name: true,
          unit: true,
          cost_price: true,
          retail_price: true,
          ean: true,
          brand_id: true,
          revenue_group_id: true,
          source_system: true,
          external_article_id: true,
          superseded_by_id: true,
          specs: true,
        },
      }),
      prisma.brand.findMany({
        where: { tenant_id: tenantId },
        select: { id: true, name: true, normalized_name: true },
      }),
      prisma.revenueGroup.findMany({
        where: { tenant_id: tenantId },
        select: { id: true, name: true, account_number: true },
      }),
    ]);

  const indexed = indexPartItems(items);
  return {
    ...indexed,
    mappingByExternalId: new Map(
      partMappings.map((m) => [m.external_id, m.entity_id]),
    ),
    brandByName: indexBrandsForImport(brands),
    revenueGroupByCode: indexRevenueGroups(revenueGroups),
    vendorIdByExternalId: new Map(
      vendorMappings.map((m) => [m.external_id, m.entity_id]),
    ),
  };
}

/** True when applying the row would write another unit over the stored one. */
function changesUnit(
  row: DryRunRowResult,
  context: PartMatchContext,
  options: ImportJobOptions,
): boolean {
  // fill_empty_only never overwrites the stored unit.
  if (row.action !== ImportRowAction.UPDATE || options.fill_empty_only) {
    return false;
  }
  const stored = context.itemById.get(row.entity_id ?? '')?.unit;
  const next = row.normalized?.unit;
  return (
    stored !== undefined &&
    typeof next === 'string' &&
    !isSameImportUnit(stored, next)
  );
}

function unitLockedRow(row: DryRunRowResult): DryRunRowResult {
  return errorRow(
    row.row_no,
    row.external_id,
    [
      {
        code: CATALOG_ITEM_UNIT_LOCKED,
        message: 'unit cannot be changed',
        field: 'unit',
      },
    ],
    // The refused unit is not imported, so no warning about it.
    row.warnings.filter(
      (warning) => warning.code !== IMPORT_ERROR_CODES.UNKNOWN_UNIT,
    ),
  );
}

/** The unit lock of apply, so that the dry run already reports the row. */
async function refuseLockedUnitChanges(
  prisma: PrismaService,
  input: ImportDryRunInput,
  context: PartMatchContext,
  rows: DryRunRowResult[],
): Promise<DryRunRowResult[]> {
  const changing = new Set(
    rows.filter((row) => changesUnit(row, context, input.options)),
  );
  const lockedIds = await findUnitLockedItemIds(prisma, input.tenantId, [
    ...new Set([...changing].map((row) => row.entity_id!)),
  ]);
  return rows.map((row) =>
    changing.has(row) && lockedIds.has(row.entity_id!)
      ? unitLockedRow(row)
      : row,
  );
}

/** Plans a parts.csv slice. Row numbers and the deadline come from the shared budget walker; duplicate SKU and supersession need the whole slice, so planning runs after the walk. */
export async function planPartDryRun(
  prisma: PrismaService,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
): Promise<DryRunRowResult[]> {
  const context = await loadPartMatchContext(
    prisma,
    input.tenantId,
    input.sourceSystem,
  );
  const oversized = oversizedRowNosFromParsedCsv(
    parsed,
    input.mapping,
    ImportEntityType.PART,
    input.planBudget,
  );
  const records: Record<string, string>[] = [];
  const rowNos: number[] = [];
  const blocked = new Map<number, DryRunRowResult>();
  planParsedCsvRowsWithBudget(parsed, input.planBudget, (rowNo, record) => {
    const externalId = cell(record, input.mapping, 'external_id') || null;
    if (oversized.has(rowNo)) {
      const blockedRow = dryRunImportGroupTooLargeRow(rowNo, externalId);
      blocked.set(rowNo, blockedRow);
      return blockedRow;
    }
    records.push(record);
    rowNos.push(rowNo);
    return {
      row_no: rowNo,
      external_id: externalId,
      action: ImportRowAction.SKIP,
      entity_id: null,
      errors: [],
      warnings: [],
      normalized: null,
    };
  });
  const planned = await refuseLockedUnitChanges(
    prisma,
    input,
    context,
    planPartDryRunRows(
      records,
      input.mapping,
      input.sourceSystem,
      input.options,
      context,
      rowNos,
    ),
  );
  if (blocked.size === 0) {
    return planned;
  }
  return [...planned, ...blocked.values()].sort(
    (left, right) => left.row_no - right.row_no,
  );
}
