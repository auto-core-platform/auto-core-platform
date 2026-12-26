import { ImportEntityType, ImportRowAction, type Prisma } from '@prisma/client';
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
import { loadAwMinutesByBrand } from './labor-import-hours.js';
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

/** Values per lookup, far below the PostgreSQL limit of 65,535 parameters. */
const OPERATION_LOOKUP_CHUNK_SIZE = 1_000;

function lookupChunks(values: string[]): string[][] {
  // PostgreSQL text cannot contain a null byte, so such cells cannot match.
  const keys = [
    ...new Set(values.filter((value) => value !== '' && !value.includes('\0'))),
  ];
  const chunks: string[][] = [];
  for (let i = 0; i < keys.length; i += OPERATION_LOOKUP_CHUNK_SIZE) {
    chunks.push(keys.slice(i, i + OPERATION_LOOKUP_CHUNK_SIZE));
  }
  return chunks;
}

/**
 * The tenant's operations, with fitments, that the file can match: by code
 * ignoring case, or by the id an external id is mapped to.
 */
async function loadMatchableOperations(
  prisma: PrismaService,
  tenantId: string,
  codes: string[],
  mappedIds: string[],
) {
  const load = (where: Prisma.LaborOperationWhereInput) =>
    prisma.laborOperation.findMany({
      where: { ...where, tenant_id: tenantId },
      include: { fitments: { where: { tenant_id: tenantId } } },
    });
  const operations: Awaited<ReturnType<typeof load>> = [];
  for (const chunk of lookupChunks(codes)) {
    operations.push(
      ...(await load({ code: { in: chunk, mode: 'insensitive' } })),
    );
  }
  const loaded = new Set(operations.map((operation) => operation.id));
  for (const chunk of lookupChunks(mappedIds.filter((id) => !loaded.has(id)))) {
    operations.push(...(await load({ id: { in: chunk } })));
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
  const [categories, makeLookup, awMinutesFor] = await Promise.all([
    prisma.laborCategory.findMany({
      where: { tenant_id: tenantId, is_active: true },
      select: { id: true, name: true },
    }),
    loadLaborMakeLookup(prisma, tenantId),
    loadAwMinutesByBrand(prisma, tenantId),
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
  const operations = await loadMatchableOperations(
    prisma,
    tenantId,
    records.map((record) => laborImportCode(record, mapping, makeContext)),
    mappings.map((row) => row.entity_id),
  );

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
      fixed_price_net:
        operation.fixed_price_net == null
          ? null
          : Number(operation.fixed_price_net),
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
    awMinutesFor,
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
