import { loadEstimatePricing } from './workshop-estimate-pricing.js';
import { Inject, Injectable } from '@nestjs/common';
import { CustomerConsentService } from '../customer-consent/customer-consent.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ScopeContextSnapshotService } from '../auth/scope-context/scope-context-snapshot.service.js';
import {
  cappedWorkshopEstimateListCount,
  fetchKeysetListPage,
} from '../common/list-cursor/index.js';
import { attachEstimateListContact } from './workshop-estimate-list-contact.js';
import type { WorkshopEstimateListBaseRow } from './dto/workshop-estimate-list-page.dto.js';
import { toEstimateListRowDto } from './workshop-estimate-list-page.mapper.js';
import {
  WORKSHOP_ESTIMATE_CURSOR_ENDPOINT,
  assertNoOffsetParams,
  buildWorkshopEstimateCursorWhere,
  resolveWorkshopEstimateCursorLimit,
  resolveWorkshopEstimateCursorSort,
  workshopEstimateListFilterContext,
  type WorkshopEstimateCursorQuery,
} from './workshop-estimate-list-cursor.js';
import {
  ESTIMATE_VERSION_SITE_LIST_SELECT,
  mapEstimateVersionListRow,
} from './workshop-estimate-version-site-list.read.query.js';
import {
  findDeviatingVersionIds,
  loadEstimateDeviations,
  type EstimateListDeviation,
} from './workshop-estimate-list-deviation.js';
import { refreshSiteOverrunState } from './workshop-estimate-deviation-refresh.js';
import type { EstimateScope } from './workshop-estimate-scope.js';
import { readOverrunThresholdPct } from './workshop-estimate-overrun-sync.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';

/**
 * Cursor list and capped count of the workshop estimates list (ADR-0035), both behind the Scope Context
 * (ADR-0038). The legacy Load more list stays in {@link WorkshopEstimateSiteVersionListService.listPage}.
 */
@Injectable()
export class WorkshopEstimateListService {
  constructor(
    private readonly scopeContext: ScopeContextSnapshotService,
    private readonly workshopSettings: WorkshopSettingsService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly consent: CustomerConsentService,
    private readonly siteContext: SiteContextService,
  ) {}

  /** Contact and follow-up of a page of the legacy Load more list (the cursor list attaches them inside its snapshot). */
  async withContact(rows: WorkshopEstimateListBaseRow[]) {
    return attachEstimateListContact(
      this.prisma,
      this.consent,
      await this.tenantContext.getTenantId(),
      await this.siteContext.getSiteId(),
      rows,
    );
  }

  async listWithCursor(
    query: WorkshopEstimateCursorQuery,
    scopeContextHeader: string | undefined,
    now: Date = new Date(),
  ) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'WorkshopEstimateController.listPage' },
      async ({ tx, siteId, tenantId, scopeContextDigest }) => {
        assertNoOffsetParams(query);
        const { field, direction, config } = resolveWorkshopEstimateCursorSort(
          query.sortField,
          query.sortDirection,
        );
        const settings = await this.workshopSettings.getSettingsForSite(
          tenantId,
          siteId,
        );
        const baseWhere = buildWorkshopEstimateCursorWhere(
          { tenantId, siteId },
          await this.withDeviatingIds(query, { tenantId, siteId }),
          settings.timezone,
          now,
        );
        const thresholdPct = await readOverrunThresholdPct(
          this.prisma,
          tenantId,
        );
        const deviations = new Map<string, EstimateListDeviation>();
        const page = await fetchKeysetListPage(
          {
            endpoint: WORKSHOP_ESTIMATE_CURSOR_ENDPOINT,
            tenantId,
            siteId,
            scopeContextDigest,
            filterHashInput: workshopEstimateListFilterContext(query),
            sortField: field,
            sortDirection: direction,
            sortConfig: config,
            cursor: query.cursor,
            limit: resolveWorkshopEstimateCursorLimit(query.limit),
            baseWhere,
          },
          {
            findMany: async (where, orderBy, take) => {
              const found = await tx.workshopEstimateVersion.findMany({
                where: {
                  AND: [
                    where,
                    { tenant_id: tenantId, estimate: { site_id: siteId } },
                  ],
                },
                orderBy,
                take,
                select: ESTIMATE_VERSION_SITE_LIST_SELECT,
              });
              const pageDeviations = await loadEstimateDeviations(
                tx.workshopOrder,
                { tenantId, siteId },
                found.map((row) => mapEstimateVersionListRow(row, now)),
                thresholdPct,
                await loadEstimatePricing(this.prisma, tenantId, siteId),
                tx.workshopEstimateVersion,
              );
              for (const [id, deviation] of pageDeviations) {
                deviations.set(id, deviation);
              }
              return found;
            },
            mapRow: (row) =>
              toEstimateListRowDto(
                mapEstimateVersionListRow(row, now),
                deviations.get(row.id),
              ),
            readSortValue: (row, prismaField) =>
              row[prismaField as keyof typeof row],
          },
        );
        return {
          ...page,
          data: await attachEstimateListContact(
            tx,
            this.consent,
            tenantId,
            siteId,
            page.data,
            now,
          ),
        };
      },
    );
  }

  private async withDeviatingIds<
    T extends Pick<WorkshopEstimateCursorQuery, 'deviating'>,
  >(
    query: T,
    scope: EstimateScope,
  ): Promise<T & { deviatingVersionIds?: string[] }> {
    if (!query.deviating) {
      return query;
    }
    await refreshSiteOverrunState(this.prisma, scope);
    return {
      ...query,
      deviatingVersionIds: await findDeviatingVersionIds(this.prisma, scope),
    };
  }

  /** Same resolver as the list, no keyset and no sort (ADR-0035 §5). */
  async cappedListCount(
    query: Pick<
      WorkshopEstimateCursorQuery,
      | 'search'
      | 'customerId'
      | 'orderId'
      | 'status'
      | 'sentFrom'
      | 'sentTo'
      | 'deviating'
    >,
    scopeContextHeader: string | undefined,
    now: Date = new Date(),
  ) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'WorkshopEstimateController.cappedCount' },
      async ({ tx, siteId, tenantId }) => {
        const settings = await this.workshopSettings.getSettingsForSite(
          tenantId,
          siteId,
        );
        return cappedWorkshopEstimateListCount(
          tx,
          { tenantId, siteId },
          buildWorkshopEstimateCursorWhere(
            { tenantId, siteId },
            await this.withDeviatingIds(query, { tenantId, siteId }),
            settings.timezone,
            now,
          ),
        );
      },
    );
  }
}
