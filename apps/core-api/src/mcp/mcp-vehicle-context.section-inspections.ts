import { buildMcpKeysetPage, keysetCursorOf } from './mcp-audit-read.mapper.js';
import { type McpKeysetCursor } from './mcp-output.util.js';
import { toMcpVehicleContextInspectionRow } from './mcp-vehicle-context.mapper.js';
import { type VehicleContextPaginatedSectionResult } from './mcp-vehicle-context-fit.util.js';
import {
  type VehicleContextSectionDeps,
  wrapSectionCursor,
} from './mcp-vehicle-context.section-context.js';

function inspectionsOlderThan(cursor: McpKeysetCursor) {
  const at = new Date(cursor.at);
  return {
    OR: [
      { inspected_on: { lt: at } },
      { inspected_on: at, id: { lt: cursor.id } },
    ],
  };
}

export async function loadInspectionsSection(
  deps: VehicleContextSectionDeps,
  vehicle: { id: string; pickerl_annual: boolean },
  tenantId: string,
  pageSize: number,
  asOf: Date,
  cursor: McpKeysetCursor | null,
): Promise<VehicleContextPaginatedSectionResult> {
  const vehicleId = vehicle.id;
  const cursorWhere = cursor ? { AND: [inspectionsOlderThan(cursor)] } : {};
  const [total, records] = await Promise.all([
    deps.prisma.vehicleInspectionRecord.count({
      where: { tenant_id: tenantId, vehicle_id: vehicleId },
    }),
    deps.prisma.vehicleInspectionRecord.findMany({
      where: {
        tenant_id: tenantId,
        vehicle_id: vehicleId,
        ...cursorWhere,
      },
      orderBy: [{ inspected_on: 'desc' }, { id: 'desc' }],
      take: pageSize + 1,
      select: {
        id: true,
        inspection_type: true,
        inspected_on: true,
        plaketten_valid_until_year: true,
        plaketten_valid_until_month: true,
        station_name: true,
      },
    }),
  ]);

  const page = buildMcpKeysetPage({
    records,
    pageSize,
    cursorOf: (record) => keysetCursorOf(record.inspected_on, record.id),
    mapRow: (record) =>
      toMcpVehicleContextInspectionRow(record, asOf, vehicle.pickerl_annual),
  });

  return {
    state: 'ok',
    data: page.data,
    meta: {
      total,
      page_size: page.meta.page_size,
      next_cursor: wrapSectionCursor('inspections', page.meta.next_cursor),
    },
    truncated: page.truncated,
    incomplete: page.meta.next_cursor !== null,
  };
}
