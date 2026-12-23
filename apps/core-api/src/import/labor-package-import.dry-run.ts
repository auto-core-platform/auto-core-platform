import { ImportEntityType } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { errorRow } from './canonical-csv-cell.util.js';
import type { ParsedCsv } from './csv-parse.util.js';
import {
  guardDryRunGroupCap,
  oversizedRowNosFromParsedCsv,
} from './import-dry-run-group-limit.js';
import { planParsedCsvRowsWithBudget } from './import-dry-run-plan-budget.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import {
  itemKey,
  laborPackageFileKind,
  normalizePackageItemRow,
  normalizePackageVersionRow,
  planPackageItemRow,
  planPackageVersionRow,
  versionKey,
  type LaborPackageMatchContext,
  type PackageWindow,
} from './labor-package-import.logic.js';

const day = (value: Date) => value.toISOString().slice(0, 10);

async function loadContext(
  prisma: PrismaService,
  tenantId: string,
  sourceSystem: string,
): Promise<LaborPackageMatchContext> {
  const mappingsOf = (entityType: ImportEntityType) =>
    prisma.externalIdMapping.findMany({
      where: {
        tenant_id: tenantId,
        entity_type: entityType,
        source_system: sourceSystem,
      },
    });
  const [own, ops, parts, packages, versions, items] = await Promise.all([
    mappingsOf(ImportEntityType.LABOR_PACKAGE),
    mappingsOf(ImportEntityType.LABOR_OPERATION),
    mappingsOf(ImportEntityType.PART),
    prisma.laborPackage.findMany({ where: { tenant_id: tenantId } }),
    // Not as a relation of the packages: that binds every package id to one query (P2029).
    prisma.laborPackageVersion.findMany({ where: { tenant_id: tenantId } }),
    prisma.laborPackageItem.findMany({ where: { tenant_id: tenantId } }),
  ]);
  const versionByKey = new Map<string, string>();
  const versionById = new Map<string, Record<string, unknown>>();
  const windowsByCode = new Map<string, PackageWindow[]>();
  const versionsByPackageId = new Map<string, typeof versions>();
  for (const version of versions) {
    const list = versionsByPackageId.get(version.package_id) ?? [];
    list.push(version);
    versionsByPackageId.set(version.package_id, list);
  }
  for (const pkg of packages) {
    const packageVersions = versionsByPackageId.get(pkg.id) ?? [];
    windowsByCode.set(
      pkg.code.toLowerCase(),
      packageVersions.map((v) => ({
        version: v.version,
        valid_from: day(v.valid_from),
        valid_to: v.valid_to ? day(v.valid_to) : null,
      })),
    );
    for (const v of packageVersions) {
      versionByKey.set(versionKey(pkg.code, v.version), v.id);
      versionById.set(v.id, {
        name: pkg.name,
        make: v.fit_make,
        description: pkg.description,
        is_active: pkg.is_active,
        valid_from: day(v.valid_from),
        valid_to: v.valid_to ? day(v.valid_to) : null,
        fixed_price_net: v.fixed_price_net ? Number(v.fixed_price_net) : null,
        fit_model: v.fit_model,
        fit_year_from: v.fit_year_from,
        fit_year_to: v.fit_year_to,
      });
    }
  }
  return {
    mappingByExternalId: new Map(own.map((m) => [m.external_id, m.entity_id])),
    versionByKey,
    versionById,
    windowsByCode,
    itemByKey: new Map(
      items.map((i) => [itemKey(i.version_id, i.sort_order), i.id]),
    ),
    itemById: new Map(
      items.map((i) => [
        i.id,
        {
          type: i.type,
          description: i.description,
          quantity: Number(i.quantity),
          unit_price: i.unit_price ? Number(i.unit_price) : null,
          labor_operation_id: i.labor_operation_id,
          catalog_item_id: i.catalog_item_id,
        },
      ]),
    ),
    operationByExternalId: new Map(
      ops.map((m) => [m.external_id, m.entity_id]),
    ),
    partByExternalId: new Map(parts.map((m) => [m.external_id, m.entity_id])),
    externalIdSeenInFile: new Map(),
    versionKeySeenInFile: new Map(),
    itemKeySeenInFile: new Map(),
    windowsInFile: new Map(),
  };
}

function rowExternalId(
  record: Record<string, string>,
  input: ImportDryRunInput,
): string | null {
  const raw = record[input.mapping.external_id ?? ''];
  return raw ? raw.trim() || null : null;
}

function planCsvRow(
  rowNo: number,
  record: Record<string, string>,
  input: ImportDryRunInput,
  ctx: LaborPackageMatchContext,
): DryRunRowResult {
  const isItem = laborPackageFileKind(input.mapping) === 'ITEM';
  const normalized = isItem
    ? normalizePackageItemRow(record, input.mapping)
    : normalizePackageVersionRow(record, input.mapping);
  if (!normalized.row) {
    return errorRow(rowNo, rowExternalId(record, input), normalized.issues);
  }
  return normalized.row.kind === 'ITEM'
    ? planPackageItemRow(rowNo, normalized.row, ctx, input.options)
    : planPackageVersionRow(rowNo, normalized.row, ctx, input.options);
}

/** Plans labor_packages.csv (versions) or labor_package_items.csv (items) against the tenant. */
export async function planLaborPackageDryRun(
  prisma: PrismaService,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
): Promise<DryRunRowResult[]> {
  const ctx = await loadContext(prisma, input.tenantId, input.sourceSystem);
  const oversized = oversizedRowNosFromParsedCsv(
    parsed,
    input.mapping,
    ImportEntityType.LABOR_PACKAGE,
    input.planBudget,
  );
  const planRow = (rowNo: number, record: Record<string, string>) =>
    guardDryRunGroupCap(
      oversized,
      rowNo,
      record[input.mapping.external_id ?? ''] ?? null,
      () => planCsvRow(rowNo, record, input, ctx),
    );
  return planParsedCsvRowsWithBudget(parsed, input.planBudget, planRow);
}
