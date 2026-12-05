import { ImportEntityType } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { cell, loadImportMappingRows } from './canonical-csv-cell.util.js';
import type { ParsedCsv } from './csv-parse.util.js';
import { collectParsedCsvRows } from './import-dry-run-plan-budget.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import { planOpenItemRows } from './legacy-open-item-import.logic.js';

/** Plans every row of an open_items.csv snapshot against the tenant's customers and legal entities. */
export async function planLegacyOpenItemDryRun(
  prisma: PrismaService,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
): Promise<DryRunRowResult[]> {
  const rows = collectParsedCsvRows(parsed, input.planBudget);
  const [customerMappings, legalEntities] = await Promise.all([
    loadImportMappingRows(
      prisma,
      input,
      ImportEntityType.CUSTOMER,
      'external_id',
      rows.map(({ record }) =>
        cell(record, input.mapping, 'customer_external_id'),
      ),
    ),
    prisma.legalEntity.findMany({
      where: { tenant_id: input.tenantId, is_active: true },
      select: { id: true, name: true },
    }),
  ]);
  return planOpenItemRows(rows, input.mapping, {
    customerIdByExternalId: new Map(
      customerMappings.map((row) => [row.external_id, row.entity_id]),
    ),
    legalEntities,
    cutoverDate: input.options.cutover_date,
  });
}
