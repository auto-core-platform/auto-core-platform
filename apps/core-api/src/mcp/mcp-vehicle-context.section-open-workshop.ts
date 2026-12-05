import type { Prisma } from '@prisma/client';
import { OPEN_WORKSHOP_ORDER_STATUSES } from '../parts-requisition/parts-requisition-lifecycle.helpers.js';
import { buildMcpKeysetPage, keysetCursorOf } from './mcp-audit-read.mapper.js';
import { type McpKeysetCursor } from './mcp-output.util.js';
import { toMcpOpenWorkshopRow } from './mcp-vehicle-context.mapper.js';
import { type VehicleContextPaginatedSectionResult } from './mcp-vehicle-context-fit.util.js';
import {
  type VehicleContextSectionDeps,
  wrapSectionCursor,
} from './mcp-vehicle-context.section-context.js';

function ordersOlderThan(cursor: McpKeysetCursor) {
  const at = new Date(cursor.at);
  return {
    OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: cursor.id } }],
  };
}

export async function loadOpenWorkshopSection(
  deps: VehicleContextSectionDeps,
  tenantId: string,
  siteId: string,
  vehicleId: string,
  pageSize: number,
  cursor: McpKeysetCursor | null,
): Promise<VehicleContextPaginatedSectionResult> {
  const baseWhere: Prisma.WorkshopOrderWhereInput = {
    tenant_id: tenantId,
    site_id: siteId,
    vehicle_id: vehicleId,
    status: { in: [...OPEN_WORKSHOP_ORDER_STATUSES] },
  };
  const cursorWhere = cursor ? { AND: [ordersOlderThan(cursor)] } : {};
  const [total, records] = await Promise.all([
    deps.prisma.workshopOrder.count({ where: baseWhere }),
    deps.prisma.workshopOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        vehicle_id: vehicleId,
        status: { in: [...OPEN_WORKSHOP_ORDER_STATUSES] },
        ...cursorWhere,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: pageSize + 1,
      select: {
        id: true,
        order_number: true,
        status: true,
        createdAt: true,
      },
    }),
  ]);

  const page = buildMcpKeysetPage({
    records,
    pageSize,
    cursorOf: (record) => keysetCursorOf(record.createdAt, record.id),
    mapRow: toMcpOpenWorkshopRow,
  });

  return {
    state: 'ok',
    data: page.data,
    meta: {
      total,
      page_size: page.meta.page_size,
      next_cursor: wrapSectionCursor('open_workshop', page.meta.next_cursor),
    },
    truncated: page.truncated,
    incomplete: page.meta.next_cursor !== null,
  };
}
