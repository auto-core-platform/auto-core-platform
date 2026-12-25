import type { PrismaService } from '../../prisma/prisma.service.js';
import { loadAccountingExportChanges } from './accounting-export-changes.js';
import {
  ACCOUNTING_EXPORT_SUMMARY_SELECT,
  exportRunFilename,
  readExportSiteIds,
  serializeExportSummary,
} from './accounting-export-summary.mapper.js';
import { loadCreatorNames } from './accounting-export-run-view.js';
import type { AccountingExportListQueryDto } from './dto/accounting-export.dto.js';
import { withIdTieBreak } from '../../common/utils/stable-order-by.js';

type ExportSite = {
  id: string;
  code: string;
  name: string;
  is_active: boolean;
};
type ExportMembership = { site_id: string };

async function loadSiteLookups(
  prisma: PrismaService,
  tenantId: string,
  userId: string,
  allSiteIds: string[],
) {
  const [sites, memberships]: [ExportSite[], ExportMembership[]] =
    await Promise.all([
      allSiteIds.length > 0
        ? prisma.site.findMany({
            where: { tenant_id: tenantId, id: { in: allSiteIds } },
            select: { id: true, code: true, name: true, is_active: true },
          })
        : Promise.resolve([] as ExportSite[]),
      allSiteIds.length > 0
        ? prisma.siteMembership.findMany({
            where: {
              tenant_id: tenantId,
              user_id: userId,
              site_id: { in: allSiteIds },
              is_active: true,
            },
            select: { site_id: true },
          })
        : Promise.resolve([] as ExportMembership[]),
    ]);
  return { sites, memberships };
}

export async function listAccountingExports(
  prisma: PrismaService,
  tenantId: string,
  userId: string,
  query: AccountingExportListQueryDto,
) {
  const page = query.page ?? 1;
  const limit = query.limit ?? 25;
  const search = query.search?.trim();

  const exportRuns = await prisma.accountingExport.findMany({
    where: {
      tenant_id: tenantId,
      ...(query.legalEntityId ? { legal_entity_id: query.legalEntityId } : {}),
    },
    select: ACCOUNTING_EXPORT_SUMMARY_SELECT,
    orderBy: withIdTieBreak({ createdAt: 'desc' }),
  });

  const allSiteIds = [
    ...new Set(
      exportRuns.flatMap((exportRun) => readExportSiteIds(exportRun.site_ids)),
    ),
  ];

  const { sites, memberships } = await loadSiteLookups(
    prisma,
    tenantId,
    userId,
    allSiteIds,
  );
  const siteById = new Map(sites.map((site) => [site.id, site]));
  const coveredSiteIds = new Set(memberships.map((row) => row.site_id));

  const authorized = exportRuns.filter((exportRun) => {
    const exportSites = readExportSiteIds(exportRun.site_ids)
      .map((siteId) => siteById.get(siteId))
      .filter((site): site is NonNullable<typeof site> => Boolean(site));

    if (
      exportSites.some((site) => !site.is_active) ||
      exportSites.some((site) => !coveredSiteIds.has(site.id))
    ) {
      return false;
    }

    if (
      search &&
      ![
        exportRunFilename(exportRun),
        exportRun.id,
        exportRun.legal_entity_id,
        exportRun.file_sha256,
      ].some((value) => value.toLowerCase().includes(search.toLowerCase()))
    ) {
      return false;
    }

    return true;
  });

  const total = authorized.length;
  const pageRows = authorized.slice((page - 1) * limit, page * limit);

  const [changes, creatorNames] = await Promise.all([
    loadAccountingExportChanges(prisma, tenantId, userId, pageRows),
    loadCreatorNames(prisma, tenantId, pageRows),
  ]);

  return {
    data: pageRows.map((row) => ({
      ...serializeExportSummary(row, creatorNames),
      changesSinceRun: changes.get(row.id) ?? null,
    })),
    meta: {
      total,
      page,
      limit,
      pageCount: Math.max(1, Math.ceil(total / limit)),
    },
  };
}
