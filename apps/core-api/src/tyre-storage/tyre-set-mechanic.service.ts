import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  TyreRackDto,
  TyreSetSearchResponseDto,
} from './dto/tyre-set-mechanic.dto.js';
import { assertTyreStorageRead } from './tyre-storage-access.js';
import { plateClauses, tyreSetNumberFilter } from './tyre-set-list.query.js';

export const TYRE_SET_SEARCH_LIMIT = 25;

/** Plate, rack or bin, and TS number only: a customer name is never a search key here. */
function searchWhere(term: string): Prisma.TyreSetWhereInput[] {
  return [
    { number: tyreSetNumberFilter(term) },
    { bin_label: { contains: term, mode: 'insensitive' } },
    { location: { code: { contains: term, mode: 'insensitive' } } },
    { vehicle: { OR: plateClauses(term) } },
  ];
}

/** Workshop-floor reads of the tyre storage (AUT-4182). Every query is scoped to tenant and active site. */
@Injectable()
export class TyreSetMechanicService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async search(q: string | undefined): Promise<TyreSetSearchResponseDto> {
    const scope = await this.scope();
    const term = q?.trim();
    if (!term) return { data: [] };
    const rows = await this.prisma.tyreSet.findMany({
      where: { ...scope, OR: searchWhere(term) },
      select: {
        id: true,
        number: true,
        season: true,
        status: true,
        bin_label: true,
        location: { select: { code: true } },
        vehicle: { select: { plate: true } },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: TYRE_SET_SEARCH_LIMIT,
    });
    return {
      data: rows.map((row) => ({
        id: row.id,
        number: row.number,
        season: row.season,
        status: row.status,
        vehiclePlate: row.vehicle?.plate ?? null,
        locationCode: row.location?.code ?? null,
        binLabel: row.bin_label,
      })),
    };
  }

  /** The customer tyre racks of the site, so a check-in or move needs no inventory permission. */
  async racks(): Promise<TyreRackDto[]> {
    const scope = await this.scope();
    const rows = await this.prisma.storageLocation.findMany({
      where: {
        tenant_id: scope.tenant_id,
        site_id: scope.site_id,
        type: 'customer_storage',
        deletedAt: null,
      },
      select: { id: true, code: true, name: true },
      orderBy: { code: 'asc' },
    });
    return rows.map((row) => ({ ...row, type: 'customer_storage' as const }));
  }

  private async scope() {
    assertTyreStorageRead(this.tenantContext);
    return {
      tenant_id: await this.tenantContext.getTenantId(),
      site_id: await this.siteContext.getSiteId(),
    };
  }
}
