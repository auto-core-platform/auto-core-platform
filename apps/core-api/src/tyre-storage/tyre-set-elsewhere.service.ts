import { Injectable } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  TyreSetElsewhereQueryDto,
  TyreSetElsewhereResponseDto,
} from './dto/tyre-set-elsewhere.dto.js';
import { buildTyreSetListWhere } from './tyre-set-list.query.js';
import { assertTyreStorageRead } from './tyre-storage-access.js';

const ROW_LIMIT = 5;

/**
 * Where matching sets lie at the caller's other sites (AUT-4189). Display only: the sets stay readable and
 * bookable at their own site alone.
 */
@Injectable()
export class TyreSetElsewhereService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async find(
    query: TyreSetElsewhereQueryDto,
  ): Promise<TyreSetElsewhereResponseDto> {
    assertTyreStorageRead(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const activeSite = await this.siteContext.getSite();
    const none = { activeSiteName: activeSite.name, total: 0, data: [] };
    const { id, search, ...filters } = query;
    // Without a term or an id this would list the other sites' whole storage.
    if (!id && !search?.trim()) return none;
    const siteIds = (await this.siteContext.listAuthorizedSiteIds()).filter(
      (siteId) => siteId !== activeSite.id,
    );
    if (siteIds.length === 0) return none;

    const where = {
      ...buildTyreSetListWhere(tenantId, activeSite.id, { ...filters, search }),
      site_id: { in: siteIds },
      ...(id ? { id } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.tyreSet.count({ where }),
      this.prisma.tyreSet.findMany({
        where,
        select: {
          id: true,
          label: true,
          status: true,
          bin_label: true,
          site: { select: { name: true } },
          location: { select: { code: true } },
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        take: ROW_LIMIT,
      }),
    ]);
    return {
      activeSiteName: activeSite.name,
      total,
      data: rows.map((row) => ({
        id: row.id,
        label: row.label,
        siteName: row.site.name,
        status: row.status,
        locationCode: row.location?.code ?? null,
        binLabel: row.bin_label,
      })),
    };
  }
}
