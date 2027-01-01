import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AuditActorType, AuditLogAction, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { requireActiveCurrentUser } from '../../site/site.authorization.js';
import {
  loadAccountingExportChanges,
  withOverlapChanges,
} from './accounting-export-changes.js';
import { computeSignedTotals } from './accounting-export-candidates.js';
import { buildValidatedExportContext } from './accounting-export-context.js';
import { hashAccountingExportRequest } from './accounting-export-hash.js';
import { listAccountingExports } from './accounting-export-list.js';
import { persistAccountingExport } from './accounting-export-persistence.js';
import {
  loadCreatorNames,
  loadRunDocuments,
} from './accounting-export-run-view.js';
import { isLeftOutOfExport } from './accounting-export-left-out.js';
import {
  assertExportGeneratable,
  planAccountingExport,
} from './accounting-export-plan.js';
import { toProfileSnapshot } from './accounting-export-profile-snapshot.js';
import { assertCompleteAccountingExportScope } from './accounting-export-scope.js';
import {
  exportProfileCanGenerate,
  resolveAccountingExportSerializer,
} from './accounting-export-serializer.registry.js';
import {
  exportRunFilename,
  readExportSiteIds,
  readLeftOut,
  serializeCreatedExport,
  serializeExportSummary,
} from './accounting-export-summary.mapper.js';
import type {
  AccountingExportDetailDto,
  AccountingExportListQueryDto,
  GenerateAccountingExportDto,
  PreviewAccountingExportDto,
  WithdrawAccountingExportDto,
} from './dto/accounting-export.dto.js';
import { withdrawAccountingExport } from './accounting-export-withdraw.js';

function serializeWithinLimits(
  dto: GenerateAccountingExportDto,
  profileSnapshot: ReturnType<typeof toProfileSnapshot>,
  createdAt: Date,
  rows: ReturnType<typeof planAccountingExport>['bookingRows'],
) {
  const serializer = resolveAccountingExportSerializer(
    profileSnapshot.profileCode,
  );
  const serialized = serializer.serialize({
    profile: profileSnapshot,
    dateFrom: dto.dateFrom,
    dateTo: dto.dateTo,
    createdAt,
    rows,
  });

  if (serialized.byteLength > serializer.limits.maxCsvBytes) {
    throw new UnprocessableEntityException({
      code: 'EXPORT_RANGE_TOO_LARGE',
      message: 'Encoded CSV exceeds the maximum export size.',
    });
  }
  return { serializer, serialized };
}

@Injectable()
export class AccountingExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async preview(dto: PreviewAccountingExportDto) {
    const context = await this.buildValidatedContext(dto);
    const { bookingRows, blockers, previewHash } = planAccountingExport(
      dto,
      context,
    );

    return {
      legalEntityId: dto.legalEntityId,
      dateFrom: dto.dateFrom,
      dateTo: dto.dateTo,
      profileVersion: context.profile.version,
      profileCode: context.profile.profile_code,
      previewHash,
      documentCount: context.candidates.length,
      leftOut: context.leftOut,
      assumedTaxRateBillNumbers: context.candidates
        .filter(
          (candidate) =>
            candidate.exportTaxRateAssumed && !isLeftOutOfExport(candidate),
        )
        .map((candidate) => candidate.number ?? candidate.id),
      rewrittenNumbers: context.candidates.flatMap(
        ({ number, numberInFile }) =>
          number && numberInFile ? [{ number, numberInFile }] : [],
      ),
      counterBookingsOnCurrentSettings: context.candidates
        .filter((candidate) => candidate.onCurrentSettings)
        .map((candidate) => candidate.number ?? candidate.id),
      rowCount: bookingRows.length,
      totals: computeSignedTotals(bookingRows),
      blockers,
      overlaps: await this.describeOverlaps(context.overlaps),
      canGenerate:
        blockers.length === 0 &&
        bookingRows.length > 0 &&
        exportProfileCanGenerate(
          context.profile.profile_code,
          context.profile.is_enabled,
        ),
    };
  }

  async generate(dto: GenerateAccountingExportDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const currentUser = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );

    const requestHash = hashAccountingExportRequest(dto);
    const existing = await this.findByIdempotencyKey(tenantId, dto);
    if (existing) {
      return this.replayIdempotent(
        tenantId,
        currentUser.id,
        existing,
        requestHash,
      );
    }

    const context = await this.buildValidatedContext(dto);
    const plan = planAccountingExport(dto, context);
    assertExportGeneratable(dto, context, plan);

    const createdAt = new Date();
    const profileSnapshot = toProfileSnapshot(context.profile);
    const { serialized, serializer } = serializeWithinLimits(
      dto,
      profileSnapshot,
      createdAt,
      plan.bookingRows,
    );

    const exportId = randomUUID();

    try {
      const created = await persistAccountingExport(
        this.prisma,
        this.tenantContext,
        {
          dto,
          tenantId,
          currentUserId: currentUser.id,
          exportId,
          createdAt,
          requestHash,
          buildFilename: ({ legalEntityName, sequence }) =>
            serializer.buildFilename({
              legalEntityId: dto.legalEntityId,
              dateFrom: dto.dateFrom,
              dateTo: dto.dateTo,
              runId: exportId,
              legalEntityName,
              sequence,
            }),
          context,
          profileSnapshot,
          manifest: plan.manifest,
          serialized,
        },
      );
      return serializeCreatedExport(created);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const raced = await this.findByIdempotencyKey(tenantId, dto);
        if (raced) {
          return this.replayIdempotent(
            tenantId,
            currentUser.id,
            raced,
            requestHash,
          );
        }
      }
      throw error;
    }
  }

  async list(query: AccountingExportListQueryDto = {}) {
    const tenantId = await this.tenantContext.getTenantId();
    const currentUser = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );

    return listAccountingExports(this.prisma, tenantId, currentUser.id, query);
  }

  private async describeOverlaps<T extends { id: string }>(
    overlaps: readonly T[],
  ) {
    const { tenantId, userId } = await this.currentActor();
    return withOverlapChanges(this.prisma, tenantId, userId, overlaps);
  }

  private async currentActor() {
    const tenantId = await this.tenantContext.getTenantId();
    const currentUser = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    return { tenantId, userId: currentUser.id };
  }

  async findOne(id: string): Promise<AccountingExportDetailDto> {
    const exportRun = await this.loadAuthorizedExport(id);
    const { tenantId, userId } = await this.currentActor();
    const changes = await loadAccountingExportChanges(
      this.prisma,
      tenantId,
      userId,
      [exportRun],
    );
    const siteIds = readExportSiteIds(exportRun.site_ids);
    const [creatorNames, run] = await Promise.all([
      loadCreatorNames(this.prisma, tenantId, [exportRun]),
      loadRunDocuments(this.prisma, tenantId, exportRun.document_manifest),
    ]);

    return {
      ...serializeExportSummary(exportRun, creatorNames),
      changesSinceRun: changes.get(exportRun.id) ?? null,
      documents: run.documents,
      grossTotal: run.grossTotal,
      profileSnapshot: exportRun.profile_snapshot as Record<string, unknown>,
      documentManifest: exportRun.document_manifest as Record<string, unknown>,
      leftOutDocuments: readLeftOut(exportRun.left_out).documents,
      siteIds,
    };
  }

  async withdraw(
    id: string,
    dto: WithdrawAccountingExportDto,
  ): Promise<AccountingExportDetailDto> {
    await this.loadAuthorizedExport(id);
    const { tenantId, userId } = await this.currentActor();
    await withdrawAccountingExport(this.prisma, this.tenantContext, {
      tenantId,
      userId,
      exportId: id,
      reason: dto.reason,
    });
    return this.findOne(id);
  }

  async download(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const exportRun = await this.loadAuthorizedExport(id);
    const currentUser = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );

    await this.prisma.auditLog.create({
      data: {
        tenant_id: tenantId,
        entity_type: 'AccountingExport',
        entity_id: exportRun.id,
        action: AuditLogAction.UPDATE,
        actor_user_id: currentUser.id,
        actor_role: this.tenantContext.getAuthenticatedUser()?.role ?? null,
        actor_type: AuditActorType.USER,
        after: {
          event: 'accounting_export.downloaded',
          sha256: exportRun.file_sha256,
          byteLength: exportRun.byte_length,
        },
      },
    });

    const filename = exportRunFilename(exportRun);

    return {
      filename,
      bytes: Buffer.from(exportRun.file_bytes),
      sha256: exportRun.file_sha256,
      byteLength: exportRun.byte_length,
    };
  }

  private buildValidatedContext(dto: PreviewAccountingExportDto) {
    return buildValidatedExportContext(this.prisma, this.tenantContext, dto);
  }

  private findByIdempotencyKey(
    tenantId: string,
    dto: GenerateAccountingExportDto,
  ) {
    return this.prisma.accountingExport.findFirst({
      where: {
        tenant_id: tenantId,
        idempotency_key: dto.idempotencyKey,
      },
    });
  }

  private async replayIdempotent(
    tenantId: string,
    userId: string,
    existing: NonNullable<
      Awaited<ReturnType<AccountingExportService['findByIdempotencyKey']>>
    >,
    requestHash: string,
  ) {
    await this.assertAuthorizedExportSites(
      tenantId,
      userId,
      readExportSiteIds(existing.site_ids),
    );
    if (existing.request_hash !== requestHash) {
      throw new ConflictException({
        code: 'EXPORT_IDEMPOTENCY_CONFLICT',
        message:
          'This idempotency key was already used with a different request body.',
      });
    }
    return serializeCreatedExport(existing);
  }

  private async loadAuthorizedExport(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const currentUser = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );

    const exportRun = await this.prisma.accountingExport.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!exportRun) {
      throw new NotFoundException('Accounting export not found');
    }

    await this.assertAuthorizedExportSites(
      tenantId,
      currentUser.id,
      readExportSiteIds(exportRun.site_ids),
    );

    return exportRun;
  }

  private async assertAuthorizedExportSites(
    tenantId: string,
    userId: string,
    siteIds: string[],
  ): Promise<void> {
    const sites = await this.prisma.site.findMany({
      where: { tenant_id: tenantId, id: { in: siteIds } },
      select: { id: true, code: true, name: true, is_active: true },
    });

    await assertCompleteAccountingExportScope(
      this.prisma,
      tenantId,
      userId,
      sites.map((site) => ({
        id: site.id,
        code: site.code,
        name: site.name,
        isActive: site.is_active,
      })),
    );
  }
}
