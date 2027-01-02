import {
  ImportEntityType,
  VehicleInspectionType,
  VehicleNoticeType,
} from '@prisma/client';
import { loadHuAuEligibility } from '../common/country-pack/hu-au-eligibility.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { dateToDay } from '../vehicle/vehicle-party-date.util.js';
import { cell, loadVehicleBoundMappings } from './canonical-csv-cell.util.js';
import { rowToRecord, type ParsedCsv } from './csv-parse.util.js';
import {
  dryRunRowNoForSlice,
  shouldStopDryRunPlanningAfterRow,
} from './import-dry-run-plan-budget.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import {
  dryRunImportGroupTooLargeRow,
  oversizedRowNosFromParsedCsv,
} from './import-dry-run-group-limit.js';
import {
  DUE_DATE_KIND,
  planVehicleDueDateRows,
  type DueDateCsvRow,
  type DueDatePlanContext,
} from './vehicle-due-date-import.logic.js';

/** The vehicles of the file that may get a HU/AU date; only asked for when a row wants one. */
async function loadHuAuVehicleIds(
  prisma: PrismaService,
  input: ImportDryRunInput,
  rows: DueDateCsvRow[],
  vehicleIds: string[],
): Promise<Set<string>> {
  const wanted = rows.some(
    (row) => cell(row.record, input.mapping, 'kind') === DUE_DATE_KIND.HU_AU,
  );
  if (!wanted) {
    return new Set();
  }
  const [vehicles, eligible] = await Promise.all([
    prisma.vehicle.findMany({
      where: { tenant_id: input.tenantId, id: { in: vehicleIds } },
      select: { id: true, site_id: true },
    }),
    loadHuAuEligibility(prisma, input.tenantId),
  ]);
  return new Set(
    vehicles
      .filter((vehicle) => eligible.allows(vehicle.site_id))
      .map((vehicle) => vehicle.id),
  );
}

async function loadDueDatePlanContext(
  prisma: PrismaService,
  input: ImportDryRunInput,
  rows: DueDateCsvRow[],
): Promise<DueDatePlanContext> {
  const { byType, vehicleIdByExternalId, vehicleIds } =
    await loadVehicleBoundMappings(prisma, input, rows, [
      ImportEntityType.VEHICLE_DUE_DATE,
    ]);
  const { tenantId } = input;
  const [inspections, notices] = await Promise.all([
    prisma.vehicleInspectionRecord.findMany({
      where: {
        tenant_id: tenantId,
        vehicle_id: { in: vehicleIds },
        inspection_type: VehicleInspectionType.PICKERL_57A,
      },
    }),
    prisma.vehicleNotice.findMany({
      where: {
        tenant_id: tenantId,
        vehicle_id: { in: vehicleIds },
        type: {
          in: [VehicleNoticeType.SERVICE_DUE, VehicleNoticeType.HU_AU_DUE],
        },
      },
    }),
  ]);
  return {
    vehicleIdByExternalId,
    dueIdByExternalId: byType(ImportEntityType.VEHICLE_DUE_DATE),
    inspections: inspections.map((record) => ({
      id: record.id,
      vehicle_id: record.vehicle_id,
      inspected_on: dateToDay(record.inspected_on) as string,
      plaketten_valid_until_year: record.plaketten_valid_until_year,
      plaketten_valid_until_month: record.plaketten_valid_until_month,
      station_name: record.station_name,
      notes: record.notes,
    })),
    serviceNotices: notices.map((notice) => ({
      id: notice.id,
      vehicle_id: notice.vehicle_id,
      external_ref: notice.external_ref,
      status: notice.status,
      type: notice.type,
      body: notice.body,
      due_date: dateToDay(notice.due_date),
      due_mileage: notice.due_mileage,
    })),
    options: input.options,
    today: viennaIsoDay(new Date()),
    huAuVehicleIds: await loadHuAuVehicleIds(prisma, input, rows, vehicleIds),
  };
}

/** Plans every vehicle due date row of an upload, in file order. */
export async function planVehicleDueDateDryRun(
  prisma: PrismaService,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
): Promise<DryRunRowResult[]> {
  const rows: { rowNo: number; record: Record<string, string> }[] = [];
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
    ImportEntityType.VEHICLE_DUE_DATE,
    input.planBudget,
  );
  const context = await loadDueDatePlanContext(prisma, input, rows);
  const planned = planVehicleDueDateRows(rows, input.mapping, context);
  return planned.map((row) =>
    oversized.has(row.row_no)
      ? dryRunImportGroupTooLargeRow(row.row_no, row.external_id)
      : row,
  );
}
