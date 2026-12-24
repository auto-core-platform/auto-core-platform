import {
  ImportEntityType,
  LegacyDocumentType,
  MigrationRunStatus,
} from '@prisma/client';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { cell, loadImportMappingRows } from './canonical-csv-cell.util.js';
import type { ParsedCsv } from './csv-parse.util.js';
import { collectParsedCsvRows } from './import-dry-run-plan-budget.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import { OPEN_ITEMS_CLOSURE_KIND } from './legacy-open-item-closure.kind.js';
import { planOpenItemRows } from './legacy-open-item-import.logic.js';

/** balance_as_of of the current (not superseded) snapshot per legal entity of the tenant. */
export async function loadCurrentSnapshotDays(
  prisma: PrismaService,
  tenantId: string,
): Promise<Map<string, string>> {
  const runs = await prisma.migrationRun.findMany({
    where: {
      tenant_id: tenantId,
      status: MigrationRunStatus.APPLIED,
      OR: [
        {
          legacy_documents: {
            some: {
              doc_type: LegacyDocumentType.OPEN_ITEM,
              superseded_by_run_id: null,
            },
          },
        },
        // A closed stock stays the newest state: an older file must not reopen it unconfirmed.
        {
          manifest_json: { path: ['kind'], equals: OPEN_ITEMS_CLOSURE_KIND },
        },
      ],
    },
    select: { legal_entity_id: true, manifest_json: true },
  });
  const days = new Map<string, string>();
  for (const run of runs) {
    const day = (run.manifest_json as { open_items_as_of?: string } | null)
      ?.open_items_as_of;
    if (
      day &&
      run.legal_entity_id &&
      day > (days.get(run.legal_entity_id) ?? '')
    ) {
      days.set(run.legal_entity_id, day);
    }
  }
  return days;
}

/** Plans every row of an open_items.csv snapshot against the tenant's customers and legal entities. */
export async function planLegacyOpenItemDryRun(
  prisma: PrismaService,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
): Promise<DryRunRowResult[]> {
  const rows = collectParsedCsvRows(parsed, input.planBudget);
  const [customerMappings, legalEntities, currentAsOf] = await Promise.all([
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
    loadCurrentSnapshotDays(prisma, input.tenantId),
  ]);
  return planOpenItemRows(rows, input.mapping, {
    customerIdByExternalId: new Map(
      customerMappings.map((row) => [row.external_id, row.entity_id]),
    ),
    legalEntities,
    cutoverDate: input.options.cutover_date,
    today: viennaIsoDay(new Date()),
    currentAsOfByLegalEntity: currentAsOf,
  });
}
