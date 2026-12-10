import { Injectable } from '@nestjs/common';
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
import { WorkshopSettingsService } from './workshop-settings.service.js';

/**
 * Cursor list and capped count of the workshop estimates list (ADR-0035), both behind the Scope Context
 * (ADR-0038). The legacy Load more list stays in {@link WorkshopEstimateSiteVersionListService.listPage}.
 */
@Injectable()
export class WorkshopEstimateListService {
  constructor(
    private readonly scopeContext: ScopeContextSnapshotService,
    private readonly workshopSettings: WorkshopSettingsService,
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly consent: CustomerConsentService,
  ) {}

  /** Contact and follow-up of a page of the legacy Load more list (the cursor list attaches them inside its snapshot). */
  async withContact(rows: WorkshopEstimateListBaseRow[]) {
    return attachEstimateListContact(
      this.prisma,
      this.consent,
      await this.tenantContext.getTenantId(),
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
          query,
          settings.timezone,
          now,
        );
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
            findMany: (where, orderBy, take) =>
              tx.workshopEstimateVersion.findMany({
                where: {
                  AND: [
                    where,
                    { tenant_id: tenantId, estimate: { site_id: siteId } },
                  ],
                },
                orderBy,
                take,
                select: ESTIMATE_VERSION_SITE_LIST_SELECT,
              }),
            mapRow: (row) =>
              toEstimateListRowDto(mapEstimateVersionListRow(row, now)),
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
            page.data,
          ),
        };
      },
    );
  }

  /** Same resolver as the list, no keyset and no sort (ADR-0035 §5). */
  async cappedListCount(
    query: Pick<
      WorkshopEstimateCursorQuery,
      'search' | 'customerId' | 'orderId' | 'status' | 'sentFrom' | 'sentTo'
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
            query,
            settings.timezone,
            now,
          ),
        );
      },
    );
  }
}
