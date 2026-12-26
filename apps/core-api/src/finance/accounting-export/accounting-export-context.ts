import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { LegalEntityAccountingProfile } from '@prisma/client';
import type { TenantContextService } from '../../common/services/tenant-context.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { requireActiveCurrentUser } from '../../site/site.authorization.js';
import { allocationRulesForProfile } from './accounting-export-allocation-rules.js';
import {
  loadAccountingExportCandidates,
  loadTenantOwnershipBlockers,
} from './accounting-export-candidates.js';
import {
  isLeftOutOfExport,
  summarizeLeftOut,
} from './accounting-export-left-out.js';
import {
  assertClosedExportPeriod,
  assertValidExportDateRange,
  rangesOverlap,
} from './accounting-export-period.js';
import { buildProfileExportBlockers } from './accounting-export-profile-snapshot.js';
import {
  assertCompleteAccountingExportScope,
  listAccountingExportSites,
} from './accounting-export-scope.js';
import type { PreviewAccountingExportDto } from './dto/accounting-export.dto.js';
import { loadExportLockDate } from '../legal-entity-finance-settings.helpers.js';

async function findOverlappingRuns(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
) {
  const runs = await prisma.accountingExport.findMany({
    where: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      withdrawn_at: null,
    },
    select: {
      id: true,
      date_from: true,
      date_to: true,
      createdAt: true,
      file_sha256: true,
      document_count: true,
    },
    orderBy: { createdAt: 'desc' },
  });

  return runs
    .filter((run) =>
      rangesOverlap(dateFrom, dateTo, run.date_from, run.date_to),
    )
    .map((run) => ({
      id: run.id,
      dateFrom: run.date_from.toISOString().slice(0, 10),
      dateTo: run.date_to.toISOString().slice(0, 10),
      createdAt: run.createdAt.toISOString(),
      fileSha256: run.file_sha256,
      documentCount: run.document_count,
    }));
}

async function loadCandidateData(
  prisma: PrismaService,
  tenantId: string,
  userId: string,
  legalEntityId: string,
  profile: LegalEntityAccountingProfile,
  dateFrom: Date,
  dateTo: Date,
) {
  const userMemberships = await prisma.siteMembership.findMany({
    where: {
      tenant_id: tenantId,
      user_id: userId,
      is_active: true,
    },
    select: { site_id: true },
  });
  const authorizedSiteIds = new Set(
    userMemberships.map((membership) => membership.site_id),
  );

  const [candidates, ownershipBlockers] = await Promise.all([
    loadAccountingExportCandidates(
      prisma,
      tenantId,
      legalEntityId,
      dateFrom,
      dateTo,
      allocationRulesForProfile(
        profile.profile_code,
        profile.serializer_params,
      ),
      authorizedSiteIds,
    ),
    loadTenantOwnershipBlockers(
      prisma,
      tenantId,
      dateFrom,
      dateTo,
      authorizedSiteIds,
    ),
  ]);
  // AUT-4672: whatever a file already holds is never written again, also into an overlapping period.
  const unwritten = candidates.filter(
    (candidate) => !candidate.alreadyExported,
  );
  return {
    candidates: unwritten.filter((candidate) => !isLeftOutOfExport(candidate)),
    leftOut: summarizeLeftOut(unwritten),
    ownershipBlockers,
  };
}

export async function buildValidatedExportContext(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  dto: PreviewAccountingExportDto,
) {
  const tenantId = await tenantContext.getTenantId();
  const currentUser = await requireActiveCurrentUser(
    prisma,
    tenantContext,
    tenantId,
  );

  const entity = await prisma.legalEntity.findFirst({
    where: { id: dto.legalEntityId, tenant_id: tenantId },
    select: { id: true },
  });
  if (!entity) {
    throw new NotFoundException('Legal entity not found');
  }

  const settings = await prisma.financeSettings.findFirst({
    where: { tenant_id: tenantId },
    select: { fiscal_year_start_month: true },
  });

  const profile = await prisma.legalEntityAccountingProfile.findFirst({
    where: {
      tenant_id: tenantId,
      legal_entity_id: dto.legalEntityId,
    },
  });
  if (!profile) {
    throw new UnprocessableEntityException({
      code: 'EXPORT_PROFILE_NOT_READY',
      message: 'Accounting export profile is not configured.',
    });
  }

  const fiscalYearStartMonth =
    profile.fiscal_year_start_month ?? settings?.fiscal_year_start_month ?? 1;

  const { dateFrom, dateTo } = assertValidExportDateRange(
    dto.dateFrom,
    dto.dateTo,
    fiscalYearStartMonth,
  );

  assertClosedExportPeriod(
    dateTo,
    await loadExportLockDate(prisma, tenantId, dto.legalEntityId),
  );

  const sites = await listAccountingExportSites(
    prisma,
    tenantId,
    dto.legalEntityId,
    dateFrom,
    dateTo,
  );
  await assertCompleteAccountingExportScope(
    prisma,
    tenantId,
    currentUser.id,
    sites,
  );

  const { candidates, leftOut, ownershipBlockers } = await loadCandidateData(
    prisma,
    tenantId,
    currentUser.id,
    dto.legalEntityId,
    profile,
    dateFrom,
    dateTo,
  );

  const overlaps = await findOverlappingRuns(
    prisma,
    tenantId,
    dto.legalEntityId,
    dateFrom,
    dateTo,
  );

  return {
    dateFrom,
    dateTo,
    profile,
    sites,
    candidates,
    leftOut,
    ownershipBlockers,
    profileBlockers: buildProfileExportBlockers(profile),
    overlaps,
  };
}

export type ValidatedExportContext = Awaited<
  ReturnType<typeof buildValidatedExportContext>
>;
