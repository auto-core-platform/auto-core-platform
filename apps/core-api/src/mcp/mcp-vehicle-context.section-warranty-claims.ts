import type { Prisma } from '@prisma/client';
import { buildMcpKeysetPage, keysetCursorOf } from './mcp-audit-read.mapper.js';
import { type McpKeysetCursor } from './mcp-output.util.js';
import { toMcpWarrantyClaimContextRow } from './mcp-vehicle-context.mapper.js';
import { type VehicleContextPaginatedSectionResult } from './mcp-vehicle-context-fit.util.js';
import {
  type VehicleContextSectionDeps,
  wrapSectionCursor,
} from './mcp-vehicle-context.section-context.js';

function claimsOlderThan(cursor: McpKeysetCursor) {
  const at = new Date(cursor.at);
  return {
    OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: cursor.id } }],
  };
}

export async function loadWarrantyClaimsSection(
  deps: VehicleContextSectionDeps,
  tenantId: string,
  siteId: string,
  vehicleId: string,
  pageSize: number,
  cursor: McpKeysetCursor | null,
): Promise<VehicleContextPaginatedSectionResult> {
  const orderScope = {
    tenant_id: tenantId,
    site_id: siteId,
    vehicle_id: vehicleId,
  };
  const baseWhere: Prisma.WarrantyClaimWhereInput = {
    tenant_id: tenantId,
    workshop_order: orderScope,
  };
  const cursorWhere = cursor ? { AND: [claimsOlderThan(cursor)] } : {};
  const [total, records] = await Promise.all([
    deps.prisma.warrantyClaim.count({ where: baseWhere }),
    deps.prisma.warrantyClaim.findMany({
      where: {
        tenant_id: tenantId,
        workshop_order: orderScope,
        ...cursorWhere,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: pageSize + 1,
      select: {
        id: true,
        workshop_order_id: true,
        type: true,
        status: true,
        claimed_amount_net: true,
        external_reference: true,
        createdAt: true,
      },
    }),
  ]);

  const page = buildMcpKeysetPage({
    records,
    pageSize,
    cursorOf: (record) => keysetCursorOf(record.createdAt, record.id),
    mapRow: toMcpWarrantyClaimContextRow,
  });

  return {
    state: 'ok',
    data: page.data,
    meta: {
      total,
      page_size: page.meta.page_size,
      next_cursor: wrapSectionCursor('warranty_claims', page.meta.next_cursor),
    },
    truncated: page.truncated,
    incomplete: page.meta.next_cursor !== null,
  };
}
