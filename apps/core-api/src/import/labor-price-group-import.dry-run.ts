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
  normalizeLaborPriceGroupRow,
  planLaborPriceGroupDryRunRow,
  type LaborPriceGroupMatchContext,
} from './labor-price-group-import.logic.js';

async function loadContext(
  prisma: PrismaService,
  tenantId: string,
  sourceSystem: string,
): Promise<LaborPriceGroupMatchContext> {
  const [mappings, groups] = await Promise.all([
    prisma.externalIdMapping.findMany({
      where: {
        tenant_id: tenantId,
        entity_type: ImportEntityType.LABOR_PRICE_GROUP,
        source_system: sourceSystem,
      },
    }),
    prisma.laborPriceGroup.findMany({ where: { tenant_id: tenantId } }),
  ]);
  return {
    mappingByExternalId: new Map(
      mappings.map((row) => [row.external_id, row.entity_id]),
    ),
    groupByCode: new Map(groups.map((g) => [g.code.toLowerCase(), g.id])),
    groupById: new Map(
      groups.map((g) => [
        g.id,
        {
          code: g.code,
          name: g.name,
          hourly_rate: Number(g.hourly_rate),
          is_active: g.is_active,
        },
      ]),
    ),
    externalIdSeenInFile: new Map<string, number>(),
    codeSeenInFile: new Map<string, number>(),
  };
}

function planCsvRow(
  rowNo: number,
  record: Record<string, string>,
  input: ImportDryRunInput,
  context: LaborPriceGroupMatchContext,
): DryRunRowResult {
  const normalized = normalizeLaborPriceGroupRow(record, input.mapping);
  if (!normalized.row) {
    const extId = record[input.mapping.external_id ?? '']?.trim() || null;
    return errorRow(rowNo, extId, normalized.issues);
  }
  return planLaborPriceGroupDryRunRow(
    rowNo,
    normalized.row,
    context,
    input.options,
  );
}

/** Plans every row of a canonical labor_price_groups.csv against the tenant's groups. */
export async function planLaborPriceGroupDryRun(
  prisma: PrismaService,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
): Promise<DryRunRowResult[]> {
  const context = await loadContext(prisma, input.tenantId, input.sourceSystem);
  const oversized = oversizedRowNosFromParsedCsv(
    parsed,
    input.mapping,
    ImportEntityType.LABOR_PRICE_GROUP,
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
