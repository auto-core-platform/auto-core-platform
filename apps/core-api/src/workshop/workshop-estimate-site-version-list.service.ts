import { Injectable } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { resolveEstimateScope } from './workshop-estimate-scope.js';
import {
  listSiteEstimateVersionsPage,
  type ListSiteEstimateVersionsFilters,
} from './workshop-estimate-version-site-list.read.js';
import {
  findDeviatingVersionIds,
  loadEstimateDeviations,
} from './workshop-estimate-list-deviation.js';
import { loadShopSuppliesSettings } from '../invoices/shop-supplies.helpers.js';
import { refreshSiteOverrunState } from './workshop-estimate-deviation-refresh.js';
import { readOverrunThresholdPct } from './workshop-estimate-overrun-sync.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';

@Injectable()
export class WorkshopEstimateSiteVersionListService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly workshopSettings: WorkshopSettingsService,
  ) {}

  async listPage(
    filters: Omit<ListSiteEstimateVersionsFilters, 'timeZone'> & {
      pageSize: number;
      cursor?: string;
    },
  ) {
    const scope = await this.scope();
    return this.listForScope(scope, filters);
  }

  /** The page of {@link listPage} with the deviation of each approved row and the deviation filter (AUT-1928). */
  async listPageWithDeviations(
    filters: Omit<
      Parameters<WorkshopEstimateSiteVersionListService['listPage']>[0],
      'deviatingVersionIds'
    > & { deviating?: boolean },
  ) {
    const scope = await this.scope();
    const { deviating, ...rest } = filters;
    const page = await this.listForScope(scope, {
      ...rest,
      deviatingVersionIds: deviating
        ? await this.deviatingIds(scope)
        : undefined,
    });
    const deviations = await loadEstimateDeviations(
      this.prisma.workshopOrder,
      scope,
      page.rows,
      await readOverrunThresholdPct(this.prisma, scope.tenantId),
      await loadShopSuppliesSettings(this.prisma, scope.tenantId, scope.siteId),
      this.prisma.workshopEstimateVersion,
    );
    return { ...page, deviations };
  }

  private async deviatingIds(
    scope: Awaited<ReturnType<WorkshopEstimateSiteVersionListService['scope']>>,
  ) {
    await refreshSiteOverrunState(this.prisma, scope);
    return findDeviatingVersionIds(this.prisma, scope);
  }

  private scope() {
    return resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
  }

  private async listForScope(
    scope: Awaited<ReturnType<WorkshopEstimateSiteVersionListService['scope']>>,
    filters: Omit<ListSiteEstimateVersionsFilters, 'timeZone'> & {
      pageSize: number;
      cursor?: string;
    },
  ) {
    const settings = await this.workshopSettings.getSettingsForSite(
      scope.tenantId,
      scope.siteId,
    );
    return listSiteEstimateVersionsPage(this.prisma, scope, {
      ...filters,
      timeZone: settings.timezone,
    });
  }
}
