import { Injectable } from '@nestjs/common';
import { SiteContextService } from '../../common/services/site-context.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { GewaehrleistungDueListQueryDto } from '../dto/gewaehrleistung-due-list.dto.js';
import {
  GEWAEHRLEISTUNG_DUE_ORDER_BY,
  gewaehrleistungDueSaleSelect,
  gewaehrleistungDueUnpagedMeta,
  gewaehrleistungDueWhere,
} from './gewaehrleistung-due.select.js';
import {
  resolveGewaehrleistungDueWindow,
  viennaIsoDay,
} from './gewaehrleistung-status.js';

/** Gewährleistung-due query with MCP customer.type select (keeps vehicle-stock-query.service unchanged). */
@Injectable()
export class GewaehrleistungDueListReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async list(query: GewaehrleistungDueListQueryDto) {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const { windowStart, windowEnd } = resolveGewaehrleistungDueWindow(
      viennaIsoDay(new Date()),
      query,
    );

    const data = await this.prisma.vehicleSale.findMany({
      where: {
        ...gewaehrleistungDueWhere(tenantId, [siteId], {
          windowStart,
          windowEnd,
        }),
        tenant_id: tenantId,
        site_id: siteId,
      },
      select: gewaehrleistungDueSaleSelect,
      orderBy: GEWAEHRLEISTUNG_DUE_ORDER_BY,
    });

    return { data, meta: gewaehrleistungDueUnpagedMeta(data.length) };
  }
}
