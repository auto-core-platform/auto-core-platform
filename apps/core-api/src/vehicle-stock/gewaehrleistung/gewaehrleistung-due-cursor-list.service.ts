import { Injectable } from '@nestjs/common';
import { SiteContextService } from '../../site/site-context.service.js';
import { ScopeContextSnapshotService } from '../../auth/scope-context/scope-context-snapshot.service.js';
import {
  cappedGewaehrleistungDueListCount,
  fetchKeysetListPage,
} from '../../common/list-cursor/index.js';
import {
  GEWAEHRLEISTUNG_DUE_CURSOR_ENDPOINT,
  assertNoGewaehrleistungDueOffsetParams,
  buildGewaehrleistungDueCursorWhere,
  gewaehrleistungDueFilterContext,
  resolveGewaehrleistungDueCursorLimit,
  resolveGewaehrleistungDueCursorSort,
  type GewaehrleistungDueCursorQuery,
} from './gewaehrleistung-due-cursor.js';
import { attachFollowUpState } from './gewaehrleistung-due-follow-up.js';
import {
  resolveGewaehrleistungStandWhere,
  resubmissionLaterWhere,
} from './gewaehrleistung-due-stand.js';
import {
  fetchResubmissionOrderedPage,
  type DuePageRequest,
} from './gewaehrleistung-due-resubmission-page.js';
import { GewaehrleistungDueContactService } from './gewaehrleistung-due-contact.service.js';
import { resolveGewaehrleistungDueSiteIds } from './gewaehrleistung-due-sites.js';
import { gewaehrleistungDueRowSelect } from './gewaehrleistung-due.select.js';

/**
 * Cursor list and capped count of the Gewährleistung-due list (ADR-0035), both behind the Scope Context
 * (ADR-0038). The unpaged list lives in {@link GewaehrleistungDueListReadService}.
 */
@Injectable()
export class GewaehrleistungDueCursorListService {
  constructor(
    private readonly scopeContext: ScopeContextSnapshotService,
    private readonly contact: GewaehrleistungDueContactService,
    private readonly siteContext: SiteContextService,
  ) {}

  private async resolveSiteIds(
    requested: string | undefined,
    activeSiteId: string,
  ) {
    return resolveGewaehrleistungDueSiteIds(
      requested,
      activeSiteId,
      requested === undefined
        ? []
        : await this.siteContext.listAuthorizedSiteIds(),
    );
  }

  findAllWithCursor(
    query: GewaehrleistungDueCursorQuery,
    scopeContextHeader: string | undefined,
  ) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'VehicleStockController.gewaehrleistungDue' },
      async ({ tx, tenantId, siteId, scopeContextDigest }) => {
        assertNoGewaehrleistungDueOffsetParams(query);
        const siteIds = await this.resolveSiteIds(query.siteId, siteId);
        const { field, direction, config } =
          resolveGewaehrleistungDueCursorSort(
            query.sortField,
            query.sortDirection,
          );
        const now = new Date();
        const standWhere = await resolveGewaehrleistungStandWhere(
          tx,
          { tenantId, siteIds },
          query.followUpStand,
          now,
        );
        const baseWhere = buildGewaehrleistungDueCursorWhere(
          tenantId,
          siteIds,
          query,
          now,
          standWhere,
          query.followUpStand,
        );
        const fetchPage = ({ where, cursor, limit, segment }: DuePageRequest) =>
          fetchKeysetListPage(
            {
              endpoint: GEWAEHRLEISTUNG_DUE_CURSOR_ENDPOINT,
              tenantId,
              siteId,
              scopeContextDigest,
              filterHashInput: {
                ...gewaehrleistungDueFilterContext(query, siteIds),
                ...(segment ? { segment } : {}),
              },
              sortField: field,
              sortDirection: direction,
              sortConfig: config,
              cursor,
              limit,
              baseWhere: where,
            },
            {
              findMany: (where, orderBy, take) =>
                tx.vehicleSale.findMany({
                  where: {
                    AND: [
                      where,
                      { tenant_id: tenantId, site_id: { in: siteIds } },
                    ],
                  },
                  select: gewaehrleistungDueRowSelect,
                  orderBy,
                  take,
                }),
              mapRow: (row) => row,
              readSortValue: (row, prismaField) =>
                row[prismaField as keyof typeof row],
            },
          );
        const page = await fetchResubmissionOrderedPage(fetchPage, {
          baseWhere,
          laterWhere:
            direction === 'asc'
              ? resubmissionLaterWhere(tenantId, now)
              : undefined,
          cursor: query.cursor,
          limit: resolveGewaehrleistungDueCursorLimit(query.limit),
        });
        return {
          ...page,
          data: await attachFollowUpState(
            tx,
            { tenantId, siteIds },
            await this.contact.withPhoneConsent(tenantId, page.data),
          ),
        };
      },
    );
  }

  /** Same resolver as the list, no keyset and no sort (ADR-0035 §5). */
  cappedListCount(
    query: Pick<
      GewaehrleistungDueCursorQuery,
      | 'endsWithinDays'
      | 'expiredWithinDays'
      | 'followUpStand'
      | 'siteId'
      | 'page'
      | 'pageSize'
    >,
    scopeContextHeader: string | undefined,
  ) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'VehicleStockController.gewaehrleistungDueCappedCount' },
      async ({ tx, tenantId, siteId }) => {
        assertNoGewaehrleistungDueOffsetParams(query);
        const siteIds = await this.resolveSiteIds(query.siteId, siteId);
        const now = new Date();
        const standWhere = await resolveGewaehrleistungStandWhere(
          tx,
          { tenantId, siteIds },
          query.followUpStand,
          now,
        );
        return cappedGewaehrleistungDueListCount(
          tx,
          { tenantId, siteIds },
          buildGewaehrleistungDueCursorWhere(
            tenantId,
            siteIds,
            query,
            now,
            standWhere,
            query.followUpStand,
          ),
        );
      },
    );
  }
}
