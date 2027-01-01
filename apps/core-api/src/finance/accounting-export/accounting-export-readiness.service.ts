import { Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { requireActiveCurrentUser } from '../../site/site.authorization.js';
import {
  loadAccountingExportCandidates,
  loadTenantOwnershipBlockers,
} from './accounting-export-candidates.js';
import {
  accountingExportDocumentHref,
  buildAccountingExportReadiness,
  type AccountingExportReadinessView,
} from './accounting-export-readiness.js';
import {
  assertValidExportDateRange,
  isExportPeriodClosed,
  parseIsoDateOnly,
  resolveFiscalYearStartMonth,
} from './accounting-export-period.js';
import {
  loadAccountingExportDraftCounts,
  type AccountingExportDraftCounts,
} from './accounting-export-drafts.js';
import { allocationRulesForProfile } from './accounting-export-allocation-rules.js';
import { exportProfileCanGenerate } from './accounting-export-serializer.registry.js';
import { computeRzlExportMissingFields } from '../accounting-profile/accounting-profile-export-readiness.js';
import {
  computeAccountingProfileGaps,
  type AccountingProfileGap,
} from '../accounting-profile/accounting-profile-gaps.js';
import { loadCoreCategoryNeeds } from '../accounting-profile/accounting-profile-readiness.js';
import {
  isDatevSupplyPeriodEnabled,
  parseAccountingProfileSerializerParams,
} from '../accounting-profile/accounting-profile.serializer-params.js';
import {
  assertCompleteAccountingExportScope,
  listAccountingExportSites,
} from './accounting-export-scope.js';
import { loadExportedDocuments } from './accounting-export-exported-documents.js';
import { exportProfileCountryMismatch } from './accounting-export-profile-country.js';
import type { AccountingExportDraftsQueryDto } from './dto/accounting-export-drafts.dto.js';
import type { AccountingExportReadinessQueryDto } from './dto/accounting-export-readiness.dto.js';
import { REVENUE_GROUPS_REQUIRING_MAPPING } from '../revenue-group.mapper.js';
import {
  actorLabel,
  resolveAuditActors,
} from '../../audit/audit-actor.resolver.js';
import { loadExportLockDate } from '../legal-entity-finance-settings.helpers.js';

const DEFAULT_PAGE_SIZE = 25;

export type AccountingExportReadinessResponse =
  AccountingExportReadinessView & {
    legalEntityId: string;
    dateFrom: string;
    dateTo: string;
    periodClosed: boolean;
    lockDate: string | null;
    /** AUT-4901: last day of the month in closing; null when nothing after the lock date is in closing. */
    closingDate: string | null;
    periodChangedAt: string | null;
    periodChangedByName: string | null;
    fiscalYearStartMonth: number;
    exportProfile: {
      configured: boolean;
      canGenerate: boolean;
      gaps: AccountingProfileGap[];
      /** AUT-4535: German company whose file carries no date of supply yet. */
      supplyPeriodOff: boolean;
    };
  };

type PeriodSettings = Awaited<ReturnType<typeof loadPeriodSettings>>;

@Injectable()
export class AccountingExportReadinessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  // Same authorization as export preview and generation: tenant admin, an
  // active user, and an active site membership for every contributing site.
  // Unlike preview, an open period or a missing or disabled profile is not
  // refused. periodClosed and exportProfile report what preview would refuse.
  async getReadiness(
    query: AccountingExportReadinessQueryDto,
  ): Promise<AccountingExportReadinessResponse> {
    const tenantId = await this.tenantContext.getTenantId();
    const currentUser = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const entityCountryIso = await assertLegalEntity(
      this.prisma,
      tenantId,
      query.legalEntityId,
    );

    const settings = await loadPeriodSettings(
      this.prisma,
      tenantId,
      query.legalEntityId,
    );
    const { dateFrom, dateTo } = assertValidExportDateRange(
      query.dateFrom,
      query.dateTo,
      resolveFiscalYearStartMonth(
        settings.profile?.fiscal_year_start_month,
        settings.fiscal_year_start_month,
      ),
    );

    const sites = await listAccountingExportSites(
      this.prisma,
      tenantId,
      query.legalEntityId,
      dateFrom,
      dateTo,
    );
    await assertCompleteAccountingExportScope(
      this.prisma,
      tenantId,
      currentUser.id,
      sites,
    );

    const authorizedSiteIds = await loadAuthorizedSiteIds(
      this.prisma,
      tenantId,
      currentUser.id,
    );
    const [candidates, ownershipBlockers, exportedDocuments] =
      await Promise.all([
        loadAccountingExportCandidates(
          this.prisma,
          tenantId,
          query.legalEntityId,
          dateFrom,
          dateTo,
          allocationRulesForProfile(
            settings.profile?.profile_code ?? null,
            settings.profile?.serializer_params,
          ),
          authorizedSiteIds,
        ),
        loadTenantOwnershipBlockers(
          this.prisma,
          tenantId,
          dateFrom,
          dateTo,
          authorizedSiteIds,
        ),
        loadExportedDocuments(
          this.prisma,
          tenantId,
          query.legalEntityId,
          dateFrom,
          dateTo,
        ),
      ]);

    const view = buildAccountingExportReadiness({
      candidates,
      ownershipBlockers,
      profileCountryMismatch: exportProfileCountryMismatch(
        settings.profile?.profile_code ?? null,
        entityCountryIso,
      ),
      sites,
      exportedDocuments,
      filters: {
        status: query.status,
        reason: query.reason,
        documentKind: query.documentKind,
        search: query.search,
        exportStatus: query.exportStatus,
      },
      sortField: query.sortField,
      sortDirection: query.sortDirection,
      page: query.page ?? 1,
      limit: query.limit ?? DEFAULT_PAGE_SIZE,
      hrefFor: accountingExportDocumentHref,
    });

    return toReadinessResponse(view, {
      legalEntityId: query.legalEntityId,
      dateFrom,
      dateTo,
      settings,
      entityCountryIso,
      gaps: await this.loadProfileGaps(tenantId, query.legalEntityId, settings),
    });
  }

  /** Unposted bills and credit notes dated in the range; never blocks anything (AUT-2894). */
  async getDraftCounts(
    query: AccountingExportDraftsQueryDto,
  ): Promise<AccountingExportDraftCounts> {
    const tenantId = await this.tenantContext.getTenantId();
    const currentUser = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    await assertLegalEntity(this.prisma, tenantId, query.legalEntityId);
    return loadAccountingExportDraftCounts(this.prisma, {
      tenantId,
      legalEntityId: query.legalEntityId,
      dateFrom: query.dateFrom ? parseIsoDateOnly(query.dateFrom) : null,
      dateTo: parseIsoDateOnly(query.dateTo),
      authorizedSiteIds: await loadAuthorizedSiteIds(
        this.prisma,
        tenantId,
        currentUser.id,
      ),
    });
  }

  private async loadProfileGaps(
    tenantId: string,
    legalEntityId: string,
    settings: PeriodSettings,
  ): Promise<AccountingProfileGap[]> {
    const [entity, revenueGroups] = await Promise.all([
      this.prisma.legalEntity.findFirst({
        where: { id: legalEntityId, tenant_id: tenantId },
        select: { country_iso: true },
      }),
      this.prisma.revenueGroup.findMany({
        where: { tenant_id: tenantId, ...REVENUE_GROUPS_REQUIRING_MAPPING },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          name: true,
          tax_rate: true,
          account_number: true,
        },
      }),
    ]);
    const countryIso = entity?.country_iso ?? 'AT';
    return computeAccountingProfileGaps(
      settings.profile,
      countryIso,
      revenueGroups,
      await loadCoreCategoryNeeds(this.prisma, tenantId, countryIso),
    );
  }
}

async function assertLegalEntity(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
): Promise<string> {
  const entity = await prisma.legalEntity.findFirst({
    where: { id: legalEntityId, tenant_id: tenantId },
    select: { id: true, country_iso: true },
  });
  if (!entity) {
    throw new NotFoundException('Legal entity not found');
  }
  return entity.country_iso;
}

async function loadPeriodSettings(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
) {
  const settings = await prisma.financeSettings.findFirst({
    where: { tenant_id: tenantId },
    select: { fiscal_year_start_month: true },
  });
  const profile = await prisma.legalEntityAccountingProfile.findFirst({
    where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
    select: {
      fiscal_year_start_month: true,
      profile_code: true,
      is_enabled: true,
      serializer_params: true,
      format_version: true,
      chart: true,
      account_length: true,
      default_debtor_account: true,
      advisor_number: true,
      client_number: true,
      mapping_rules: true,
    },
  });
  const lockDate = await loadExportLockDate(prisma, tenantId, legalEntityId);
  return {
    lock_date: lockDate,
    period: await loadPeriodChange(prisma, tenantId, legalEntityId, lockDate),
    fiscal_year_start_month: settings?.fiscal_year_start_month,
    profile,
  };
}

/** AUT-4901: the month in closing, and who last moved one of the two dates of this company. */
async function loadPeriodChange(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  lockDate: Date | null,
) {
  const row = await prisma.legalEntityFinanceSettings.findFirst({
    where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
    select: {
      closing_date: true,
      period_changed_at: true,
      period_changed_by_user_id: true,
    },
  });
  const closing = row?.closing_date ?? null;
  const userId = row?.period_changed_by_user_id ?? null;
  const actors = await resolveAuditActors(prisma, tenantId, [userId]);
  const actor = userId ? actors.get(userId) : undefined;
  return {
    closingDate:
      closing && (!lockDate || closing > lockDate)
        ? closing.toISOString().slice(0, 10)
        : null,
    periodChangedAt: row?.period_changed_at?.toISOString() ?? null,
    periodChangedByName: actor ? actorLabel(actor) : null,
  };
}

async function loadAuthorizedSiteIds(
  prisma: PrismaService,
  tenantId: string,
  userId: string,
): Promise<Set<string>> {
  const memberships = await prisma.siteMembership.findMany({
    where: { tenant_id: tenantId, user_id: userId, is_active: true },
    select: { site_id: true },
  });
  return new Set(memberships.map((membership) => membership.site_id));
}

/** Same export-only gaps preview and generation block on (RZL). */
function profileExportGapCount(profile: {
  profile_code: string | null;
  format_version: string | null;
  chart: string | null;
  account_length: number | null;
  default_debtor_account: string | null;
  serializer_params: unknown;
}): number {
  return computeRzlExportMissingFields({
    profileCode: profile.profile_code,
    formatVersion: profile.format_version,
    chart: profile.chart,
    accountLength: profile.account_length,
    defaultDebtorAccount: profile.default_debtor_account,
    serializerParams:
      parseAccountingProfileSerializerParams(profile.serializer_params).rzl ??
      {},
  }).length;
}

/** AUT-4535: only Germany taxes by the month of supply regardless of the invoice date. */
function isSupplyPeriodOff(countryIso: string, serializerParams: unknown) {
  return countryIso === 'DE' && !isDatevSupplyPeriodEnabled(serializerParams);
}

function toReadinessResponse(
  view: AccountingExportReadinessView,
  period: {
    legalEntityId: string;
    dateFrom: Date;
    dateTo: Date;
    settings: PeriodSettings;
    gaps: AccountingProfileGap[];
    entityCountryIso: string;
  },
): AccountingExportReadinessResponse {
  const { lock_date: lockDate, profile } = period.settings;

  return {
    ...view,
    legalEntityId: period.legalEntityId,
    dateFrom: period.dateFrom.toISOString().slice(0, 10),
    dateTo: period.dateTo.toISOString().slice(0, 10),
    periodClosed: isExportPeriodClosed(period.dateTo, lockDate),
    lockDate: lockDate ? lockDate.toISOString() : null,
    ...period.settings.period,
    fiscalYearStartMonth: resolveFiscalYearStartMonth(
      profile?.fiscal_year_start_month,
      period.settings.fiscal_year_start_month,
    ),
    exportProfile: {
      configured: Boolean(profile),
      canGenerate: profile
        ? exportProfileCanGenerate(profile.profile_code, profile.is_enabled) &&
          profileExportGapCount(profile) === 0
        : false,
      gaps: period.gaps,
      supplyPeriodOff: isSupplyPeriodOff(
        period.entityCountryIso,
        profile?.serializer_params,
      ),
    },
  };
}
