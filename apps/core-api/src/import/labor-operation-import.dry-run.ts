import { ImportEntityType, ImportRowAction } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { cell, loadImportMappingRows } from './canonical-csv-cell.util.js';
import { rowToRecord, type ParsedCsv } from './csv-parse.util.js';
import { planParsedCsvRowsWithBudget } from './import-dry-run-plan-budget.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import {
  guardDryRunGroupCap,
  oversizedRowNosFromParsedCsv,
} from './import-dry-run-group-limit.js';
import {
  loadLaborMakeLookup,
  normalizeLaborMakePrefixes,
} from './labor-operation-make.js';
import {
  laborImportCode,
  normalizeLaborOperationRow,
  planLaborOperationDryRunRow,
  type LaborMatchContext,
  type LaborOperationSnapshot,
} from './labor-operation-import.logic.js';

function mapFitment(fitment: {
  make: string;
  model: string;
  year_from: number | null;
  year_to: number | null;
  engine_code: string | null;
}) {
  return {
    make: fitment.make,
    model: fitment.model,
    year_from: fitment.year_from,
    year_to: fitment.year_to,
    engine_code: fitment.engine_code,
  };
}

/** Bound parameters per lookup stay far below the PostgreSQL limit of 65,535. */
const OPERATION_ID_CHUNK_SIZE = 1_000;

/**
 * Ids of the tenant's operations whose code equals one of the file's codes,
 * ignoring case. All codes travel as one array parameter.
 */
async function findOperationIdsByCode(
  prisma: PrismaService,
  tenantId: string,
  codes: string[],
): Promise<string[]> {
  // PostgreSQL text cannot contain a null byte, so such cells cannot match.
  const keys = [
    ...new Set(codes.filter((code) => code !== '' && !code.includes('\0'))),
  ];
  if (keys.length === 0) {
    return [];
  }
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id::text AS id
    FROM labor_operations
    WHERE tenant_id = ${tenantId}
      AND lower(code) IN (
        SELECT lower(file_code) FROM unnest(${keys}::text[]) AS file_code
      )`;
  return rows.map((row) => row.id);
}

async function loadOperationsById(
  prisma: PrismaService,
  tenantId: string,
  ids: string[],
) {
  const unique = [...new Set(ids)];
  const operations = [];
  for (
    let offset = 0;
    offset < unique.length;
    offset += OPERATION_ID_CHUNK_SIZE
  ) {
    const chunk = unique.slice(offset, offset + OPERATION_ID_CHUNK_SIZE);
    operations.push(
      ...(await prisma.laborOperation.findMany({
        where: { tenant_id: tenantId, id: { in: chunk } },
        include: { fitments: { where: { tenant_id: tenantId } } },
      })),
    );
  }
  return operations;
}

/** Loads only what the file's rows can match, so the catalog size does not matter. */
async function loadLaborMatchContext(
  prisma: PrismaService,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
): Promise<LaborMatchContext> {
  const { tenantId, mapping } = input;
  const [categories, makeLookup] = await Promise.all([
    prisma.laborCategory.findMany({
      where: { tenant_id: tenantId, is_active: true },
      select: { id: true, name: true },
    }),
    loadLaborMakeLookup(prisma, tenantId),
  ]);
  const makeContext = {
    makePrefixes: normalizeLaborMakePrefixes(input.options.labor_make_prefixes),
    canonicalMakeByKey: makeLookup.canonicalMakeByKey,
  };
  const records = parsed.rows.map((row) => rowToRecord(parsed.headers, row));
  const mappings = await loadImportMappingRows(
    prisma,
    input,
    ImportEntityType.LABOR_OPERATION,
    'external_id',
    records.map((record) => cell(record, mapping, 'external_id')),
  );
  const codeMatchIds = await findOperationIdsByCode(
    prisma,
    tenantId,
    records.map((record) => laborImportCode(record, mapping, makeContext)),
  );
  const operations = await loadOperationsById(prisma, tenantId, [
    ...mappings.map((row) => row.entity_id),
    ...codeMatchIds,
  ]);

  const operationByCode = new Map<string, string>();
  const operationById = new Map<string, LaborOperationSnapshot>();
  for (const operation of operations) {
    operationByCode.set(operation.code.toLowerCase(), operation.id);
    operationById.set(operation.id, {
      code: operation.code,
      description: operation.description,
      standard_aw: Number(operation.standard_aw),
      hourly_rate: Number(operation.hourly_rate),
      internal_cost:
        operation.internal_cost !== null
          ? Number(operation.internal_cost)
          : null,
      category_id: operation.category_id,
      fitments: operation.fitments.map(mapFitment),
      make_brand_id: operation.make_brand_id,
    });
  }

  const categoryByName = new Map<string, string>();
  for (const category of categories) {
    categoryByName.set(category.name.trim().toLowerCase(), category.id);
  }

  return {
    ...makeContext,
    mappingByExternalId: new Map(
      mappings.map((row) => [row.external_id, row.entity_id]),
    ),
    operationByCode,
    operationById,
    categoryByName,
    externalIdSeenInFile: new Map<string, number>(),
    codeSeenInFile: new Map<string, number>(),
    brandIdByMake: makeLookup.brandIdByMake,
  };
}

function planLaborCsvRow(
  rowNo: number,
  record: Record<string, string>,
  input: ImportDryRunInput,
  context: LaborMatchContext,
): DryRunRowResult {
  const normalized = normalizeLaborOperationRow(record, input.mapping, context);
  if (!normalized.row) {
    return {
      row_no: rowNo,
      external_id: record[input.mapping.external_id ?? ''] ?? null,
      action: ImportRowAction.ERROR,
      entity_id: null,
      errors: normalized.issues,
      warnings: normalized.warnings,
      normalized: null,
    };
  }

  return planLaborOperationDryRunRow(
    rowNo,
    normalized.row,
    context,
    input.options,
    normalized.warnings,
  );
}

/** Plans every labor operation row of an upload, in file order. */
export async function planLaborOperationDryRun(
  prisma: PrismaService,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
): Promise<DryRunRowResult[]> {
  const context = await loadLaborMatchContext(prisma, input, parsed);
  const oversized = oversizedRowNosFromParsedCsv(
    parsed,
    input.mapping,
    ImportEntityType.LABOR_OPERATION,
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
        () => planLaborCsvRow(rowNo, record, input, context),
      ),
  );
}
