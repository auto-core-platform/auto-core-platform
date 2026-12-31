import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { CloudTasksService } from '../../../../common/services/cloud-tasks.service.js';
import { enqueueOrGeneratePdf } from '../../../../common/pdf/pdf-generation-dispatch.js';
import { PdfStorage } from '../../../../common/pdf/pdf-storage.js';
import { TenantContextService } from '../../../../common/services/tenant-context.service.js';
import { DocumentBrandingAssetStorage } from '../../../../document-branding/document-branding-asset-storage.js';
import { loadBrandLogoBytes } from '../../../../invoices/invoice-pdf-branding.helpers.js';
import { PrismaService } from '../../../../prisma/prisma.service.js';
import {
  loadMemberSiteScope,
  type MemberSiteScope,
} from '../../../receivables/member-site-ids.js';
import type { DunningNoticeSnapshot } from '../dunning-notice.snapshot.js';
import { assertDunningBankDetails } from './dunning-bank-details.js';
import {
  dunningNoticeArchiveIdentity,
  publishDunningNoticePdf,
} from './dunning-notice-pdf.archive.js';
import type { DunningNoticePdfDto } from './dunning-notice-pdf.dto.js';
import { DunningNoticePdfRenderer } from './dunning-notice-pdf.renderer.js';

const NOTICE_SELECT = {
  id: true,
  notice_number: true,
  snapshot: true,
  pdf_archive_bucket: true,
  pdf_archive_key: true,
  pdf_archive_generation: true,
  pdf_archive_sha256: true,
  pdf_generated_at: true,
} as const;

/** The letter of an approved notice: rendered once, archived, then served from the archive. */
@Injectable()
export class DunningNoticePdfService {
  private readonly logger = new Logger(DunningNoticePdfService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly storage: PdfStorage,
    private readonly cloudTasks: CloudTasksService,
    private readonly renderer: DunningNoticePdfRenderer,
    private readonly brandingStorage: DocumentBrandingAssetStorage,
  ) {}

  /** Idempotent. Deployed environments queue it for the PDF worker; dev and test render inline. */
  async requestGeneration(
    noticeId: string,
    params: { targetBaseUrl: string },
  ): Promise<DunningNoticePdfDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const memberScope = await loadMemberSiteScope(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const notice = await this.findNotice(tenantId, noticeId, memberScope);
    if (notice.pdf_archive_sha256) return toPdfDto(notice);

    const outcome = await enqueueOrGeneratePdf({
      kind: 'dunning-notice',
      resourceId: notice.id,
      resourceName: 'dunning notice',
      tenantId,
      targetBaseUrl: params.targetBaseUrl,
      cloudTasks: this.cloudTasks,
      nodeEnv: process.env.NODE_ENV,
      logger: this.logger,
      clearError: () => Promise.resolve(),
      generateInline: () => this.generateNow(notice.id),
      storeEnqueueError: () => Promise.resolve(),
    });
    return outcome.mode === 'enqueued' ? toPdfDto(notice) : outcome.result;
  }

  /** Render, upload and record. Also runs in the PDF worker, without a user. */
  async generateNow(noticeId: string): Promise<DunningNoticePdfDto> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertEnabled(tenantId);
    const notice = await this.findNotice(tenantId, noticeId);
    if (notice.pdf_archive_sha256) return toPdfDto(notice);

    const snapshot = notice.snapshot as unknown as DunningNoticeSnapshot;
    assertDunningBankDetails(snapshot.seller);
    const logoPng = await loadBrandLogoBytes(
      this.brandingStorage,
      'logo' in snapshot.branding ? snapshot.branding.logo : null,
    );
    const pdf = await this.renderer.render(tenantId, snapshot, logoPng);
    const archive = await publishDunningNoticePdf(
      this.storage,
      dunningNoticeArchiveIdentity(tenantId, notice.id, snapshot),
      pdf,
    );
    // Written once: a parallel writer finds the columns set and changes nothing.
    await this.prisma.dunningNotice.updateMany({
      where: { tenant_id: tenantId, id: notice.id, pdf_archive_key: null },
      data: {
        pdf_archive_bucket: archive.bucket,
        pdf_archive_key: archive.key,
        pdf_archive_generation: archive.generation,
        pdf_archive_sha256: archive.sha256,
        pdf_generated_at: new Date(),
      },
    });
    return toPdfDto(await this.findNotice(tenantId, notice.id));
  }

  /** The archived bytes, verified against the recorded SHA-256. */
  async download(
    noticeId: string,
  ): Promise<{ body: Buffer; filename: string }> {
    const tenantId = await this.tenantContext.getTenantId();
    const memberScope = await loadMemberSiteScope(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const notice = await this.findNotice(tenantId, noticeId, memberScope);
    const {
      pdf_archive_bucket: bucket,
      pdf_archive_key: key,
      pdf_archive_generation: generation,
      pdf_archive_sha256: sha256,
    } = notice;
    if (!bucket || !key || !generation || !sha256) {
      throw new NotFoundException('Dunning PDF is not generated yet');
    }
    const archive = await this.storage.readImmutableObjectGeneration({
      bucket,
      key,
      generation,
      expectedSha256: sha256,
      validateMetadata: (metadata) =>
        metadata.tenant_id === tenantId &&
        metadata.dunning_notice_id === notice.id,
    });
    return { body: archive.body, filename: `${notice.notice_number}.pdf` };
  }

  private async assertEnabled(tenantId: string): Promise<void> {
    const settings = await this.prisma.financeSettings.findFirst({
      where: { tenant_id: tenantId },
      select: { dunning_enabled: true },
    });
    if (!settings?.dunning_enabled) throw new NotFoundException();
  }

  private async findNotice(
    tenantId: string,
    id: string,
    memberScope?: MemberSiteScope,
  ) {
    const notice = await this.prisma.dunningNotice.findFirst({
      where: {
        tenant_id: tenantId,
        id,
        ...(memberScope
          ? {
              legal_entity_id: { in: memberScope.legalEntityIds },
              positions: {
                every: { invoice: { site_id: { in: memberScope.siteIds } } },
              },
            }
          : {}),
      },
      select: NOTICE_SELECT,
    });
    if (!notice) throw new NotFoundException();
    return notice;
  }
}

function toPdfDto(notice: {
  id: string;
  pdf_archive_sha256: string | null;
  pdf_generated_at: Date | null;
}): DunningNoticePdfDto {
  return {
    noticeId: notice.id,
    status: notice.pdf_archive_sha256 ? 'READY' : 'PENDING',
    sha256: notice.pdf_archive_sha256,
    generatedAt: notice.pdf_generated_at?.toISOString() ?? null,
  };
}
