import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  WARRANTY_CLAIM_OVERVIEW_PAGE_SIZE,
  type ListWarrantyClaimOverviewQueryDto,
  type WarrantyClaimOverviewResponseDto,
  type WarrantyClaimOverviewRowDto,
} from './dto/warranty-claim-overview.dto.js';
import {
  assertWarrantyClaimAccess,
  compareByWarrantyDeadline,
} from './warranty-claim.rules.js';

const rowSelect = {
  id: true,
  workshop_order_id: true,
  type: true,
  status: true,
  claimed_amount_net: true,
  submit_by_date: true,
  follow_up_date: true,
  createdAt: true,
  workshop_order: {
    select: {
      order_number: true,
      site: { select: { id: true, name: true } },
      vehicle: { select: { make: true, model: true, plate: true } },
    },
  },
} satisfies Prisma.WarrantyClaimSelect;

type OverviewRow = Prisma.WarrantyClaimGetPayload<{ select: typeof rowSelect }>;

function toDay(value: Date | null): string | null {
  return value?.toISOString().slice(0, 10) ?? null;
}

function toOverviewRow(
  row: OverviewRow,
  activeSiteId: string | null,
): WarrantyClaimOverviewRowDto {
  const { site, vehicle, order_number } = row.workshop_order;
  return {
    id: row.id,
    workshopOrderId: row.workshop_order_id,
    orderNumber: order_number,
    // The where clause only lets orders of an authorized site through, so the site is there.
    siteId: site!.id,
    siteName: site!.name,
    isActiveSite: site!.id === activeSiteId,
    vehicleName: [vehicle.make, vehicle.model].filter(Boolean).join(' '),
    vehiclePlate: vehicle.plate,
    type: row.type,
    status: row.status,
    claimedAmountNet: row.claimed_amount_net?.toFixed(2) ?? null,
    submitByDate: toDay(row.submit_by_date),
    followUpDate: toDay(row.follow_up_date),
    createdAt: row.createdAt.toISOString(),
  };
}

/** AUT-4231: claims across all orders of the caller's own sites, the next deadline first. */
@Injectable()
export class WarrantyClaimOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async list(
    query: ListWarrantyClaimOverviewQueryDto,
  ): Promise<WarrantyClaimOverviewResponseDto> {
    assertWarrantyClaimAccess(this.tenantContext);
    const [tenantId, siteIds, activeSiteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.listAuthorizedSiteIds(),
      this.siteContext.resolveSiteId(),
    ]);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? WARRANTY_CLAIM_OVERVIEW_PAGE_SIZE;
    const statuses = query.status ?? [];
    const where: Prisma.WarrantyClaimWhereInput = {
      tenant_id: tenantId,
      workshop_order: { tenant_id: tenantId, site_id: { in: siteIds } },
      ...(statuses.length > 0 ? { status: { in: statuses } } : {}),
    };

    // The sort day depends on the status, which orderBy cannot express. A workshop has few claims, so the
    // sort keys of all of them are read and only the page itself is loaded in full.
    const keys = await this.prisma.warrantyClaim.findMany({
      where,
      select: {
        id: true,
        status: true,
        submit_by_date: true,
        follow_up_date: true,
        createdAt: true,
      },
    });
    const ids = keys
      .sort(compareByWarrantyDeadline)
      .slice((page - 1) * pageSize, page * pageSize)
      .map((key) => key.id);
    const rows = ids.length
      ? await this.prisma.warrantyClaim.findMany({
          where: { ...where, id: { in: ids } },
          select: rowSelect,
        })
      : [];
    const byId = new Map(rows.map((row) => [row.id, row]));

    return {
      data: ids.flatMap((id) => {
        const row = byId.get(id);
        return row ? [toOverviewRow(row, activeSiteId)] : [];
      }),
      meta: { total: keys.length, page, pageSize },
    };
  }
}
