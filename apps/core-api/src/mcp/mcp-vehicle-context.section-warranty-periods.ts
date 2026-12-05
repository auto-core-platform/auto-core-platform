import type { Prisma } from '@prisma/client';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { toGewaehrleistungReadFields } from '../vehicle-stock/vehicle-sale.warranty.js';
import { buildMcpKeysetPage, keysetCursorOf } from './mcp-audit-read.mapper.js';
import { type McpKeysetCursor } from './mcp-output.util.js';
import { toMcpWarrantyPeriodRow } from './mcp-vehicle-context.mapper.js';
import { type VehicleContextPaginatedSectionResult } from './mcp-vehicle-context-fit.util.js';
import {
  type VehicleContextSectionDeps,
  wrapSectionCursor,
} from './mcp-vehicle-context.section-context.js';

function salesOlderThan(cursor: McpKeysetCursor) {
  const at = new Date(cursor.at);
  return {
    OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: cursor.id } }],
  };
}

export async function loadWarrantyPeriodsSection(
  deps: VehicleContextSectionDeps,
  tenantId: string,
  siteId: string,
  vehicleId: string,
  asOf: Date,
  pageSize: number,
  cursor: McpKeysetCursor | null,
): Promise<VehicleContextPaginatedSectionResult> {
  const today = viennaIsoDay(asOf);
  const baseWhere: Prisma.VehicleSaleWhereInput = {
    tenant_id: tenantId,
    site_id: siteId,
    vehicle_id: vehicleId,
  };
  const cursorWhere = cursor ? { AND: [salesOlderThan(cursor)] } : {};
  const [total, records] = await Promise.all([
    deps.prisma.vehicleSale.count({ where: baseWhere }),
    deps.prisma.vehicleSale.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        vehicle_id: vehicleId,
        ...cursorWhere,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: pageSize + 1,
      select: {
        id: true,
        sale_number: true,
        contract_concluded_at: true,
        handed_over_at: true,
        gewaehrleistung_ends_on: true,
        presumption_ends_on: true,
        gewaehrleistung_rule_version: true,
        gewaehrleistung_shortened_negotiated: true,
        buyer_is_consumer: true,
        createdAt: true,
      },
    }),
  ]);

  const page = buildMcpKeysetPage({
    records,
    pageSize,
    cursorOf: (record) => keysetCursorOf(record.createdAt, record.id),
    mapRow: (sale) =>
      toMcpWarrantyPeriodRow(sale, toGewaehrleistungReadFields(sale, today)),
  });

  return {
    state: 'ok',
    data: page.data,
    meta: {
      total,
      page_size: page.meta.page_size,
      next_cursor: wrapSectionCursor('warranty_periods', page.meta.next_cursor),
    },
    truncated: page.truncated,
    incomplete: page.meta.next_cursor !== null,
  };
}
