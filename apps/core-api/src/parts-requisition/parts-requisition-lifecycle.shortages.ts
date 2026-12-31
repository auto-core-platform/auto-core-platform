import {
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import type { AtpService } from '../inventory/atp.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PartsShortageResponseDto } from './dto/parts-shortage-response.dto.js';
import type { PartsShortagesQueryDto } from './dto/parts-shortages-query.dto.js';
import { loadItemCoverage } from './parts-requisition-lifecycle.coverage.js';
import {
  hasShortage,
  toShortageResponse,
} from './parts-requisition-lifecycle.mappers.js';
import {
  loadTransferCoverage,
  transferKey,
} from './parts-requisition-lifecycle.transfer-coverage.js';
import {
  OPEN_WORKSHOP_ORDER_STATUSES,
  type ShortageLine,
} from './parts-requisition-lifecycle.types.js';
import { loadVendorHints } from './parts-requisition-lifecycle.vendor-hints.js';

export async function fetchShortages(
  prisma: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  query: PartsShortagesQueryDto,
  atpService: AtpService,
): Promise<{
  data: PartsShortageResponseDto[];
  meta: Record<string, number>;
}> {
  const lines = await prisma.workshopTaskLineItem.findMany({
    where: {
      tenant_id: tenantId,
      type: WorkshopLineItemType.PART,
      OR: [
        { part_execution_status: null },
        {
          part_execution_status: {
            not: WorkshopPartLineExecutionStatus.CANCELLED,
          },
        },
      ],
      workshop_task: {
        tenant_id: tenantId,
        workshop_order: {
          tenant_id: tenantId,
          site_id: siteId,
          status: { in: [...OPEN_WORKSHOP_ORDER_STATUSES] },
          ...(query.workshopOrderId ? { id: query.workshopOrderId } : {}),
          site: { is_active: true },
        },
      },
    },
    select: {
      id: true,
      workshop_task_id: true,
      item_no: true,
      description: true,
      quantity: true,
      pick_not_found_bin: true,
      catalog_item_id: true,
      catalog_item: {
        select: {
          cost_price: true,
          brand_id: true,
          unit: true,
          brand: { select: { name: true } },
        },
      },
      parts_reservations: {
        where: { tenant_id: tenantId },
        select: {
          quantity: true,
          quantity_consumed: true,
          quantity_staged: true,
          quantity_returned: true,
          status: true,
        },
      },
      workshop_task: {
        select: {
          id: true,
          workshop_order: {
            select: {
              id: true,
              order_number: true,
              site_id: true,
              scheduled_start_at: true,
              vehicle: {
                select: {
                  make: true,
                  make_brand_id: true,
                  plate: true,
                },
              },
              customer: {
                select: {
                  type: true,
                  first_name: true,
                  last_name: true,
                  company_name: true,
                },
              },
            },
          },
        },
      },
    },
    orderBy: [{ workshop_task_id: 'asc' }, { id: 'asc' }],
  });

  const itemIds = [
    ...new Set(
      lines.flatMap((line) =>
        line.catalog_item_id ? [line.catalog_item_id] : [],
      ),
    ),
  ];
  const coverage = await loadItemCoverage(prisma, atpService, {
    tenantId,
    siteId,
    itemIds,
  });
  const transferCoverage = await loadTransferCoverage(prisma, atpService, {
    tenantId,
    siteId,
    itemIds,
    workshopOrderIds: [
      ...new Set(lines.map((line) => line.workshop_task.workshop_order.id)),
    ],
  });

  const vendorHints = await loadVendorHints(
    prisma,
    tenantId,
    siteId,
    lines.filter((line) => hasShortage(line as ShortageLine)),
  );

  const data = lines
    .map((line) => {
      const itemId = line.catalog_item_id ?? '';
      return toShortageResponse(
        line as ShortageLine,
        coverage.get(itemId),
        {
          otherSites: transferCoverage.otherSites.get(itemId) ?? [],
          openTransfers:
            transferCoverage.transfers.get(
              transferKey(line.workshop_task.workshop_order.id, itemId),
            ) ?? [],
        },
        vendorHints(itemId, line.catalog_item?.brand_id ?? null),
      );
    })
    .filter(
      (shortage): shortage is PartsShortageResponseDto => shortage !== null,
    );

  return {
    data,
    meta: {
      total: data.length,
      page: 1,
      pageSize: data.length || 1,
      pageCount: 1,
    },
  };
}
