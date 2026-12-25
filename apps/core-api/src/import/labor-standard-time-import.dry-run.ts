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
import type { DryRunRowResult, ImportJobOptions } from './import.types.js';
import {
  loadLaborMakeLookup,
  normalizeLaborMakePrefixes,
} from './labor-operation-make.js';
import { loadAwMinutesByBrand } from './labor-import-hours.js';
import {
  normalizeStandardTimeRow,
  planStandardTimeDryRunRow,
  standardTimeKey,
  type StandardTimeMatchContext,
} from './labor-standard-time-import.logic.js';

async function loadContext(
  prisma: PrismaService,
  tenantId: string,
  sourceSystem: string,
  options: ImportJobOptions,
): Promise<StandardTimeMatchContext> {
  const [
    mappings,
    operations,
    fitments,
    { canonicalMakeByKey, brandIdByMake },
    awMinutesFor,
  ] = await Promise.all([
    prisma.externalIdMapping.findMany({
      where: {
        tenant_id: tenantId,
        entity_type: ImportEntityType.LABOR_STANDARD_TIME,
        source_system: sourceSystem,
      },
    }),
    prisma.laborOperation.findMany({
      where: { tenant_id: tenantId },
      select: { id: true, code: true, make_brand_id: true },
    }),
    prisma.laborFitment.findMany({ where: { tenant_id: tenantId } }),
    loadLaborMakeLookup(prisma, tenantId),
    loadAwMinutesByBrand(prisma, tenantId),
  ]);
  const fitmentByKey: StandardTimeMatchContext['fitmentByKey'] = new Map();
  const qualifiersByOperation: StandardTimeMatchContext['qualifiersByOperation'] =
    new Map();
  for (const fitment of fitments) {
    if (fitment.standard_aw !== null) {
      const list = qualifiersByOperation.get(fitment.labor_operation_id) ?? [];
      qualifiersByOperation.set(fitment.labor_operation_id, [...list, fitment]);
    }
    fitmentByKey.set(
      standardTimeKey(fitment.labor_operation_id, fitment, canonicalMakeByKey),
      {
        id: fitment.id,
        standard_aw:
          fitment.standard_aw === null ? null : Number(fitment.standard_aw),
      },
    );
  }
  return {
    mappingByExternalId: new Map(
      mappings.map((row) => [row.external_id, row.entity_id]),
    ),
    operationByCode: new Map(
      operations.map((o) => [
        o.code.toLowerCase(),
        { id: o.id, make_brand_id: o.make_brand_id },
      ]),
    ),
    brandIdByMake,
    fitmentByKey,
    qualifiersByOperation,
    fitmentIds: new Set(fitments.map((f) => f.id)),
    canonicalMakeByKey,
    awMinutesFor,
    makePrefixes: normalizeLaborMakePrefixes(options.labor_make_prefixes),
    externalIdSeenInFile: new Map<string, number>(),
    keySeenInFile: new Map<string, number>(),
  };
}

function planCsvRow(
  rowNo: number,
  record: Record<string, string>,
  input: ImportDryRunInput,
  context: StandardTimeMatchContext,
): DryRunRowResult {
  const normalized = normalizeStandardTimeRow(record, input.mapping);
  if (!normalized.row) {
    const extId = record[input.mapping.external_id ?? '']?.trim() || null;
    return errorRow(rowNo, extId, normalized.issues);
  }
  return planStandardTimeDryRunRow(
    rowNo,
    normalized.row,
    context,
    input.options,
  );
}

/** Plans every row of a canonical labor_standard_times.csv against the tenant's operations and fitments. */
export async function planStandardTimeDryRun(
  prisma: PrismaService,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
): Promise<DryRunRowResult[]> {
  const context = await loadContext(
    prisma,
    input.tenantId,
    input.sourceSystem,
    input.options,
  );
  const oversized = oversizedRowNosFromParsedCsv(
    parsed,
    input.mapping,
    ImportEntityType.LABOR_STANDARD_TIME,
    input.planBudget,
  );
  return planParsedCsvRowsWithBudget(
    parsed,
    input.planBudget,
    (rowNo, record) =>
      guardDryRunGroupCap(
        oversized,
        rowNo,
        record[input.mapping.external_id ?? ''] ?? null,
        () => planCsvRow(rowNo, record, input, context),
      ),
  );
}
