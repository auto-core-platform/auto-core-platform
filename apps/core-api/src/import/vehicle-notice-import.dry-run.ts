import { ImportEntityType } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { dateToDay } from '../vehicle/vehicle-party-date.util.js';
import { loadVehicleBoundMappings } from './canonical-csv-cell.util.js';
import type { ParsedCsv } from './csv-parse.util.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import {
  dryRunImportGroupTooLargeRow,
  oversizedRowNosFromParsedCsv,
} from './import-dry-run-group-limit.js';
import {
  planVehicleNoticeRows,
  type NoticeCsvRow,
  type NoticePlanContext,
} from './vehicle-notice-import.logic.js';
import { collectDryRunRows } from './vehicle-import-shared.util.js';

async function loadNoticePlanContext(
  prisma: PrismaService,
  input: ImportDryRunInput,
  rows: NoticeCsvRow[],
): Promise<NoticePlanContext> {
  const { byType, vehicleIdByExternalId, vehicleIds } =
    await loadVehicleBoundMappings(prisma, input, rows, [
      ImportEntityType.VEHICLE_NOTICE,
    ]);
  const notices = await prisma.vehicleNotice.findMany({
    where: { tenant_id: input.tenantId, vehicle_id: { in: vehicleIds } },
  });
  return {
    vehicleIdByExternalId,
    noticeIdByExternalId: byType(ImportEntityType.VEHICLE_NOTICE),
    notices: notices.map((notice) => ({
      id: notice.id,
      vehicle_id: notice.vehicle_id,
      type: notice.type,
      title: notice.title,
      body: notice.body,
      status: notice.status,
      due_date: dateToDay(notice.due_date),
      due_mileage: notice.due_mileage,
      external_ref: notice.external_ref,
      resolved_at: notice.resolved_at?.toISOString() ?? null,
    })),
    options: input.options,
    today: viennaIsoDay(new Date()),
  };
}

/** Plans every vehicle notice row of an upload, in file order. */
export async function planVehicleNoticeDryRun(
  prisma: PrismaService,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
): Promise<DryRunRowResult[]> {
  const rows: NoticeCsvRow[] = collectDryRunRows(input, parsed);
  const oversized = oversizedRowNosFromParsedCsv(
    parsed,
    input.mapping,
    ImportEntityType.VEHICLE_NOTICE,
    input.planBudget,
  );
  const context = await loadNoticePlanContext(prisma, input, rows);
  return planVehicleNoticeRows(rows, input.mapping, context).map((row) =>
    oversized.has(row.row_no)
      ? dryRunImportGroupTooLargeRow(row.row_no, row.external_id)
      : row,
  );
}
