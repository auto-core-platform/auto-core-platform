import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { SiteContextService } from '../site/site-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  decodeDomainEventFeedCursor,
  encodeDomainEventFeedCursor,
  sequenceFromCursor,
} from './domain-event.cursor.js';
import { toDomainEventEnvelope } from './domain-event-feed.mapper.js';
import {
  DOMAIN_EVENT_QUERY_POOL,
  type DomainEventQueryPool,
  queryVisibleDomainEvents,
} from './domain-event-visibility.js';

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 25;

export type ListDomainEventsQuery = {
  cursor?: string;
  pageSize?: number;
  eventType?: string;
};

export type DomainEventFeedPage = {
  data: ReturnType<typeof toDomainEventEnvelope>[];
  meta: { next_cursor: string | null };
};

@Injectable()
export class DomainEventFeedService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly permissions: PermissionResolver,
    @Optional()
    @Inject(DOMAIN_EVENT_QUERY_POOL)
    private readonly queryPool?: DomainEventQueryPool,
  ) {}

  async listFeed(query: ListDomainEventsQuery): Promise<DomainEventFeedPage> {
    const access = await this.permissions.resolveUser(
      this.tenantContext.getAuthenticatedUser(),
    );
    if (!access?.permissions.has('agent.domain_event.read')) {
      throw new ForbiddenException(
        'Domain event feed requires the owner or admin role.',
      );
    }
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    if (authorizedSiteIds.length === 0) {
      return { data: [], meta: { next_cursor: null } };
    }

    const pageSize = clampPageSize(query.pageSize);
    const cursor = await this.resolveCursor(
      tenantId,
      authorizedSiteIds,
      query.cursor,
    );

    const rows = await queryVisibleDomainEvents(
      {
        tenantId,
        siteIds: authorizedSiteIds,
        eventType: query.eventType,
        afterCursor: cursor ?? undefined,
        limit: pageSize + 1,
      },
      this.queryPool ?? this.prisma.pool,
    );

    const hasMore = rows.length > pageSize;
    const page = hasMore ? rows.slice(0, pageSize) : rows;
    const last = page.at(-1);
    return {
      data: page.map(toDomainEventEnvelope),
      meta: {
        next_cursor:
          hasMore && last
            ? encodeDomainEventFeedCursor({
                sequence: last.sequence,
                id: last.id,
              })
            : null,
      },
    };
  }

  private async resolveCursor(
    tenantId: string,
    authorizedSiteIds: string[],
    raw?: string,
  ): Promise<{ sequence: bigint; id: string } | null> {
    if (!raw) {
      return null;
    }
    const decoded = decodeDomainEventFeedCursor(raw);
    if (!decoded) {
      throw new BadRequestException('cursor is invalid');
    }
    const anchor = await this.prisma.domainEvent.findFirst({
      where: {
        tenant_id: tenantId,
        id: decoded.id,
        sequence: sequenceFromCursor(decoded),
        site_id: { in: authorizedSiteIds },
      },
      select: { id: true, sequence: true },
    });
    if (!anchor) {
      throw new BadRequestException('cursor is invalid');
    }
    return { sequence: anchor.sequence, id: anchor.id };
  }
}

function clampPageSize(pageSize?: number): number {
  if (!pageSize || !Number.isFinite(pageSize) || pageSize < 1) {
    return DEFAULT_PAGE_SIZE;
  }
  return Math.min(Math.floor(pageSize), MAX_PAGE_SIZE);
}
