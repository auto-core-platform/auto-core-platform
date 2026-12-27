import type { LegalEntityAccountingProfile } from '@prisma/client';
import { REVENUE_GROUPS_REQUIRING_MAPPING } from '../finance/revenue-group.mapper.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { resolveAccountingAllocation } from '../finance/accounting-profile/accounting-profile.resolver.js';
import {
  buildRequiredSourceCategories,
  loadCoreCategoryNeeds,
  type CoreCategoryNeeds,
} from '../finance/accounting-profile/accounting-profile-readiness.js';
import {
  FIXED_SOURCE_CATEGORY_KEYS,
  normalizeAccountingTaxRate,
  revenueGroupSourceCategoryKey,
  type SourceCategoryDefinition,
} from '../finance/accounting-profile/accounting-profile.types.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SALES_ORDER_ALLOWED_TAX_RATES_BY_COUNTRY } from '../sales/helpers/sales-order-update.helpers.js';
import { computeSellerReadiness } from '../site/legal-entity-readiness.js';

/**
 * The one setup list (AUT-3229): platform, settings and dashboard all read it from here.
 * A step is done only when the work behind it is really possible.
 */
export const TENANT_SETUP_STEP_IDS = [
  'company',
  'site',
  'team',
  'workstations',
  'accounting',
  'firstOrder',
  'firstInvoice',
] as const;

export type TenantSetupStepId = (typeof TENANT_SETUP_STEP_IDS)[number];

export type TenantSetupProgress = {
  steps: Record<TenantSetupStepId, boolean>;
  doneCount: number;
  totalCount: number;
  nextStep: TenantSetupStepId | null;
};

/** Progress plus what a tenant member needs to jump to the open spot. Never sent to the platform. */
export type TenantSetupStatus = TenantSetupProgress & {
  incompleteLegalEntityIds: string[];
  unmappedLegalEntityIds: string[];
  /** Tax rates (e.g. "13.00") that lack an account in at least one legal entity. */
  unmappedTaxRates: string[];
  sitesWithoutMembers: number;
};

export function buildSetupProgress(
  steps: Record<TenantSetupStepId, boolean>,
): TenantSetupProgress {
  return {
    steps,
    doneCount: TENANT_SETUP_STEP_IDS.filter((id) => steps[id]).length,
    totalCount: TENANT_SETUP_STEP_IDS.length,
    nextStep: TENANT_SETUP_STEP_IDS.find((id) => !steps[id]) ?? null,
  };
}

export const NEW_TENANT_SETUP_STEPS: Record<TenantSetupStepId, boolean> = {
  company: false,
  site: false,
  team: false,
  workstations: false,
  accounting: false,
  firstOrder: false,
  firstInvoice: false,
};

type RevenueGroupRow = {
  id: number;
  name: string;
  tax_rate: { toString(): string };
  account_number: string;
};

/**
 * Categories an invoice line can resolve to: every tax rate of the country for labor, manual lines
 * and the default revenue groups, plus each other revenue group at its own rate.
 */
export function buildIssuanceCategories(
  countryIso: 'AT' | 'DE',
  revenueGroups: RevenueGroupRow[],
  defaultRevenueGroupIds: readonly number[],
  core: CoreCategoryNeeds,
): SourceCategoryDefinition[] {
  const anyRateKeys: string[] = [
    FIXED_SOURCE_CATEGORY_KEYS.LABOR,
    FIXED_SOURCE_CATEGORY_KEYS.MANUAL_LINE,
    ...defaultRevenueGroupIds.map(revenueGroupSourceCategoryKey),
  ];
  const ownRate = buildRequiredSourceCategories(revenueGroups, core).filter(
    (category) => !anyRateKeys.includes(category.key),
  );
  const everyRate = anyRateKeys.flatMap((key) =>
    SALES_ORDER_ALLOWED_TAX_RATES_BY_COUNTRY[countryIso].map((rate) => ({
      key,
      label: key,
      taxMode: 'STANDARD' as const,
      taxRate: normalizeAccountingTaxRate(String(rate)),
      suggestedRevenueAccount: null,
    })),
  );
  return [...everyRate, ...ownRate];
}

/** Tax rates an invoice could carry that the profile cannot book, decided by the issuance resolver. */
export function findUnmappedTaxRates(
  profile: LegalEntityAccountingProfile | undefined,
  countryIso: 'AT' | 'DE',
  categories: SourceCategoryDefinition[],
): string[] {
  const unmapped = categories.filter(
    (category) =>
      !profile ||
      !resolveAccountingAllocation(profile, countryIso, {
        sourceCategoryKey: category.key,
        sourceCategoryLabel: category.label,
        taxMode: category.taxMode,
        taxRate: category.taxRate,
      }),
  );
  return [...new Set(unmapped.map((category) => category.taxRate))];
}

/** Sequential on purpose: the platform list reads several tenants at once from the shared pool. */
async function readAccountingGaps(
  prisma: PrismaService,
  tenantId: string,
  entities: { id: string; country_iso: 'AT' | 'DE' }[],
) {
  const profiles = await prisma.legalEntityAccountingProfile.findMany({
    where: { tenant_id: tenantId },
  });
  const revenueGroups = await prisma.revenueGroup.findMany({
    where: { tenant_id: tenantId, ...REVENUE_GROUPS_REQUIRING_MAPPING },
    select: {
      id: true,
      name: true,
      tax_rate: true,
      account_number: true,
      is_active: true,
    },
  });
  const settings = await prisma.financeSettings.findFirst({
    where: { tenant_id: tenantId },
    select: {
      default_revenue_group_labor_id: true,
      default_revenue_group_fee_id: true,
      default_revenue_group_manual_id: true,
    },
  });
  // A deactivated group needs a mapping, but is never applied as a default to new lines.
  const activeGroupIds = new Set(
    revenueGroups.filter((group) => group.is_active).map((group) => group.id),
  );
  const defaultIds = Object.values(settings ?? {}).filter(
    (id): id is number => typeof id === 'number' && activeGroupIds.has(id),
  );

  const unmappedLegalEntityIds: string[] = [];
  const unmappedTaxRates = new Set<string>();
  for (const entity of entities) {
    const core = await loadCoreCategoryNeeds(
      prisma,
      tenantId,
      entity.country_iso,
    );
    const rates = findUnmappedTaxRates(
      profiles.find((profile) => profile.legal_entity_id === entity.id),
      entity.country_iso,
      buildIssuanceCategories(
        entity.country_iso,
        revenueGroups,
        [...new Set(defaultIds)],
        core,
      ),
    );
    if (rates.length > 0) unmappedLegalEntityIds.push(entity.id);
    rates.forEach((rate) => unmappedTaxRates.add(rate));
  }
  return {
    unmappedLegalEntityIds,
    unmappedTaxRates: [...unmappedTaxRates].sort(
      (a, b) => Number(b) - Number(a),
    ),
  };
}

async function readSitesAndWork(prisma: PrismaService, tenantId: string) {
  const sites = await prisma.site.findMany({
    where: { tenant_id: tenantId },
    select: { id: true, is_active: true },
  });
  const siteIds = sites.map((site) => site.id);
  const activeSiteIds = sites
    .filter((site) => site.is_active)
    .map((site) => site.id);
  const staffed = await prisma.siteMembership.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: activeSiteIds },
      is_active: true,
      tenantMember: { is_active: true },
    },
    distinct: ['site_id'],
    select: { site_id: true },
  });
  const bay = await prisma.bay.findFirst({
    where: {
      tenant_id: tenantId,
      site_id: { in: activeSiteIds },
      is_active: true,
    },
    select: { id: true },
  });
  // Orders and invoices count wherever they were written, including old rows without a site.
  const workshopOrder = await prisma.workshopOrder.findFirst({
    where: {
      tenant_id: tenantId,
      OR: [{ site_id: { in: siteIds } }, { site_id: null }],
      status: { not: 'CANCELLED' },
    },
    select: { id: true },
  });
  const salesOrder = workshopOrder
    ? null
    : await prisma.salesOrder.findFirst({
        where: {
          invoice_only: false,
          tenant_id: tenantId,
          OR: [{ site_id: { in: siteIds } }, { site_id: null }],
          status: { not: 'CANCELLED' },
        },
        select: { id: true },
      });
  const invoice = await prisma.invoice.findFirst({
    where: {
      tenant_id: tenantId,
      OR: [{ site_id: { in: siteIds } }, { site_id: null }],
      status: { not: 'DRAFT' },
    },
    select: { id: true },
  });
  const staffedIds = new Set(staffed.map((row) => row.site_id));
  return {
    siteCount: activeSiteIds.length,
    sitesWithoutMembers: activeSiteIds.filter((id) => !staffedIds.has(id))
      .length,
    hasWorkstation: bay !== null,
    hasOrder: Boolean(workshopOrder ?? salesOrder),
    hasInvoice: invoice !== null,
  };
}

async function readStatus(
  prisma: PrismaService,
  tenantId: string,
): Promise<TenantSetupStatus> {
  const entities = await prisma.legalEntity.findMany({
    where: { tenant_id: tenantId, is_active: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const incompleteLegalEntityIds = entities
    .filter((entity) => !computeSellerReadiness(entity).isReady)
    .map((entity) => entity.id);
  const accounting = await readAccountingGaps(prisma, tenantId, entities);
  const work = await readSitesAndWork(prisma, tenantId);
  const hasEntity = entities.length > 0;
  const hasSite = work.siteCount > 0;

  return {
    ...buildSetupProgress({
      company: hasEntity && incompleteLegalEntityIds.length === 0,
      site: hasSite,
      team: hasSite && work.sitesWithoutMembers === 0,
      workstations: work.hasWorkstation,
      accounting: hasEntity && accounting.unmappedLegalEntityIds.length === 0,
      firstOrder: work.hasOrder,
      firstInvoice: work.hasInvoice,
    }),
    incompleteLegalEntityIds,
    ...accounting,
    sitesWithoutMembers: work.sitesWithoutMembers,
  };
}

/**
 * Reads one tenant inside a system context bound to exactly that tenant, so the platform (no member of
 * the tenant) and the tenant's own members get the same answer. Every query filters by `tenant_id`.
 */
export function loadTenantSetupStatus(
  prisma: PrismaService,
  tenantId: string,
): Promise<TenantSetupStatus> {
  return TenantContextStorage.run(async () => {
    TenantContextStorage.setUser({
      userId: 'tenant-setup-status',
      email: 'tenant-setup-status@system.local',
      tenantId,
      role: 'SYSTEM',
    });
    return await readStatus(prisma, tenantId);
  });
}
