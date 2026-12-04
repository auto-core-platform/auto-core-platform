import { ImportEntityType } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { cell, loadImportMappingRows } from './canonical-csv-cell.util.js';
import { rowToRecord, type ParsedCsv } from './csv-parse.util.js';
import {
  dryRunImportGroupTooLargeRow,
  oversizedRowNosFromParsedCsv,
} from './import-dry-run-group-limit.js';
import {
  dryRunRowNoForSlice,
  shouldStopDryRunPlanningAfterRow,
} from './import-dry-run-plan-budget.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import {
  planTyreSetRows,
  type TyreSetCsvRow,
  type TyreSetLocationInfo,
  type TyreSetPlanContext,
  type TyreSetVehicleInfo,
} from './tyre-set-import.logic.js';

async function loadTyreSetPlanContext(
  prisma: PrismaService,
  input: ImportDryRunInput,
  rows: TyreSetCsvRow[],
): Promise<TyreSetPlanContext> {
  const { tenantId } = input;
  const loadByCell = (type: ImportEntityType, field: string) =>
    loadImportMappingRows(
      prisma,
      input,
      type,
      'external_id',
      rows.map(({ record }) => cell(record, input.mapping, field)),
    );

  const [customerMappings, vehicleMappings, tyreSetMappings, sites] =
    await Promise.all([
      loadByCell(ImportEntityType.CUSTOMER, 'customer_external_id'),
      loadByCell(ImportEntityType.VEHICLE, 'vehicle_external_id'),
      loadByCell(ImportEntityType.TYRE_SET, 'external_id'),
      prisma.site.findMany({
        where: { tenant_id: tenantId, is_active: true },
        select: { id: true, code: true },
      }),
    ]);

  const vehicleIds = [...new Set(vehicleMappings.map((m) => m.entity_id))];
  const siteIds = sites.map((s) => s.id);

  const [vehicles, locations] = await Promise.all([
    vehicleIds.length > 0
      ? prisma.vehicle.findMany({
          where: { tenant_id: tenantId, id: { in: vehicleIds } },
          select: { id: true, customer_id: true },
        })
      : Promise.resolve([]),
    siteIds.length > 0
      ? prisma.storageLocation.findMany({
          where: {
            tenant_id: tenantId,
            site_id: { in: siteIds },
            deletedAt: null,
          },
          select: { id: true, site_id: true, code: true, name: true },
        })
      : Promise.resolve([]),
  ]);

  const vehicleById = new Map(vehicles.map((v) => [v.id, v]));
  const vehicleByExternalId = new Map<string, TyreSetVehicleInfo>();
  for (const mapping of vehicleMappings) {
    const vehicle = vehicleById.get(mapping.entity_id);
    if (vehicle) {
      vehicleByExternalId.set(mapping.external_id, vehicle);
    }
  }

  const locationsBySiteId = new Map<string, TyreSetLocationInfo[]>();
  for (const loc of locations) {
    const list = locationsBySiteId.get(loc.site_id) ?? [];
    list.push(loc);
    locationsBySiteId.set(loc.site_id, list);
  }

  return {
    customerIdByExternalId: new Map(
      customerMappings.map((m) => [m.external_id, m.entity_id]),
    ),
    vehicleByExternalId,
    siteByCode: new Map(sites.map((s) => [s.code, s])),
    locationsBySiteId,
    tyreSetIdByExternalId: new Map(
      tyreSetMappings.map((m) => [m.external_id, m.entity_id]),
    ),
    options: input.options,
    today: viennaIsoDay(new Date()),
  };
}

/** Plans every tyre set row of an upload in file order. */
export async function planTyreSetDryRun(
  prisma: PrismaService,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
): Promise<DryRunRowResult[]> {
  const rows: TyreSetCsvRow[] = [];
  for (let index = 0; index < parsed.rows.length; index++) {
    if (shouldStopDryRunPlanningAfterRow(input.planBudget, rows.length)) {
      break;
    }
    rows.push({
      rowNo: dryRunRowNoForSlice(input.planBudget, index),
      record: rowToRecord(parsed.headers, parsed.rows[index]),
    });
    input.planBudget?.onAfterRowPlanned?.();
    if (shouldStopDryRunPlanningAfterRow(input.planBudget, rows.length)) {
      break;
    }
  }
  const oversized = oversizedRowNosFromParsedCsv(
    parsed,
    input.mapping,
    ImportEntityType.TYRE_SET,
    input.planBudget,
  );
  const context = await loadTyreSetPlanContext(prisma, input, rows);
  const planned = planTyreSetRows(rows, input.mapping, context);
  return planned.map((row) =>
    oversized.has(row.row_no)
      ? dryRunImportGroupTooLargeRow(row.row_no, row.external_id)
      : row,
  );
}
