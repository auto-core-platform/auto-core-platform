import { Injectable } from '@nestjs/common';
import { SiteContextService } from '../../site/site-context.service.js';
import { FOLLOW_UP_DUE_FILTER } from '../../follow-up/follow-up.status.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { resolveGewaehrleistungDueSiteIds } from './gewaehrleistung-due-sites.js';
import { attachFollowUpState } from './gewaehrleistung-due-follow-up.js';
import { resolveGewaehrleistungStandWhere } from './gewaehrleistung-due-stand.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { GewaehrleistungDueListQueryDto } from '../dto/gewaehrleistung-due-list.dto.js';
import {
  GEWAEHRLEISTUNG_DUE_ORDER_BY,
  gewaehrleistungDueRowSelect,
  gewaehrleistungDueUnpagedMeta,
  gewaehrleistungDueWhere,
} from './gewaehrleistung-due.select.js';
import {
  resolveGewaehrleistungDueWindow,
  viennaIsoDay,
} from './gewaehrleistung-status.js';

/** The one unpaged Gewährleistung-due query, used by the REST list and the MCP tool. */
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
    const now = new Date();
    const { windowStart, windowEnd } = resolveGewaehrleistungDueWindow(
      viennaIsoDay(now),
      query,
    );
    const siteIds = resolveGewaehrleistungDueSiteIds(
      query.siteId,
      siteId,
      query.siteId === undefined
        ? []
        : await this.siteContext.listAuthorizedSiteIds(),
    );

    const standWhere = await resolveGewaehrleistungStandWhere(
      this.prisma,
      { tenantId, siteIds },
      query.followUpStand,
      now,
    );

    const data = await this.prisma.vehicleSale.findMany({
      where: {
        ...gewaehrleistungDueWhere(
          tenantId,
          siteIds,
          query.followUpStand === FOLLOW_UP_DUE_FILTER
            ? null
            : { windowStart, windowEnd },
          standWhere,
        ),
        tenant_id: tenantId,
        site_id: { in: siteIds },
      },
      select: gewaehrleistungDueRowSelect,
      orderBy: GEWAEHRLEISTUNG_DUE_ORDER_BY,
    });

    return {
      data: await attachFollowUpState(this.prisma, { tenantId, siteIds }, data),
      meta: gewaehrleistungDueUnpagedMeta(data.length),
    };
  }
}
