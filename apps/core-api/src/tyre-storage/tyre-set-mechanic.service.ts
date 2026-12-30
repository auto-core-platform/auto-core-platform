import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { normalizePlate } from '../vehicle/vehicle-plate.util.js';
import type {
  TyreRackDto,
  TyreSetSearchHitDto,
  TyreSetSearchResponseDto,
} from './dto/tyre-set-mechanic.dto.js';
import { assertTyreStorageRead } from './tyre-storage-access.js';
import { tyreSetNumberFilter } from './tyre-set-list.query.js';
import { loadPreparedSince } from './tyre-set-staging.read.js';

export const TYRE_SET_SEARCH_LIMIT = 25;

const HIT_SELECT = {
  id: true,
  number: true,
  season: true,
  status: true,
  bin_label: true,
  location: { select: { code: true } },
  vehicle: { select: { plate: true } },
} satisfies Prisma.TyreSetSelect;

type HitRow = Prisma.TyreSetGetPayload<{ select: typeof HIT_SELECT }>;

/**
 * Plate, rack or bin, and TS number only: a customer name or VIN is never a search key here.
 * Check-out and dispose keep `bin_label`, so a place only matches while the set is stored.
 */
function searchWhere(term: string): Prisma.TyreSetWhereInput[] {
  const normalized = normalizePlate(term);
  const contains = { contains: term, mode: 'insensitive' } as const;
  return [
    { number: tyreSetNumberFilter(term) },
    {
      status: 'IN_STORAGE',
      OR: [{ bin_label: contains }, { location: { code: contains } }],
    },
    ...(normalized
      ? [{ vehicle: { plate_normalized: { contains: normalized } } }]
      : []),
    { vehicle: { plate: contains } },
  ];
}

/** Whole Fach, TS number or plate: these rank before partial matches, so the limit never hides them. */
function exactWhere(term: string): Prisma.TyreSetWhereInput[] {
  const normalized = normalizePlate(term);
  const equals = { equals: term, mode: 'insensitive' } as const;
  const number = tyreSetNumberFilter(term);
  return [
    { number: number.equals === undefined ? equals : number },
    { status: 'IN_STORAGE', bin_label: equals },
    ...(normalized ? [{ vehicle: { plate_normalized: normalized } }] : []),
    { vehicle: { plate: equals } },
  ];
}

function toSearchHit(
  row: HitRow,
  preparedSince: Map<string, string>,
): TyreSetSearchHitDto {
  const stored = row.status === 'IN_STORAGE';
  return {
    id: row.id,
    number: row.number,
    season: row.season,
    status: row.status,
    vehiclePlate: row.vehicle?.plate ?? null,
    locationCode: stored ? (row.location?.code ?? null) : null,
    binLabel: stored ? row.bin_label : null,
    preparedSince: preparedSince.get(row.id) ?? null,
  };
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
    if (!term) return { data: [], hasMore: false };
    // One row over the limit tells whether the list was cut off.
    const exact = await this.findHits(
      { ...scope, OR: exactWhere(term) },
      TYRE_SET_SEARCH_LIMIT + 1,
    );
    const partial = await this.findHits(
      {
        ...scope,
        id: { notIn: exact.map((row) => row.id) },
        OR: searchWhere(term),
      },
      Math.max(TYRE_SET_SEARCH_LIMIT + 1 - exact.length, 0),
    );
    const rows = [...exact, ...partial];
    const hits = rows.slice(0, TYRE_SET_SEARCH_LIMIT);
    const preparedSince = await loadPreparedSince(
      this.prisma,
      { tenantId: scope.tenant_id, siteId: scope.site_id },
      hits.filter((row) => row.status === 'IN_STORAGE').map((row) => row.id),
    );
    return {
      data: hits.map((row) => toSearchHit(row, preparedSince)),
      hasMore: rows.length > TYRE_SET_SEARCH_LIMIT,
    };
  }

  private findHits(where: Prisma.TyreSetWhereInput, take: number) {
    return this.prisma.tyreSet.findMany({
      where,
      select: HIT_SELECT,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take,
    });
  }

  /** The customer tyre racks of the site, so a check-in or move needs no inventory permission. */
  async racks(): Promise<TyreRackDto[]> {
    const scope = await this.scope();
    const rows = await this.prisma.storageLocation.findMany({
      where: {
        tenant_id: scope.tenant_id,
        site_id: scope.site_id,
        type: 'customer_storage',
        is_active: true,
        is_system: false,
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
