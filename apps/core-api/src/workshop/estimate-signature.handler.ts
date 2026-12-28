import {
  ConflictException,
  Inject,
  Injectable,
  OnModuleInit,
} from '@nestjs/common';
import { WorkshopEstimateStatus } from '@prisma/client';
import type {
  Prisma,
  SignatureRequest,
  SignatureRequestChannel,
} from '@prisma/client';
import { InternalServerErrorException } from '@nestjs/common';
import { PdfStorage } from '../common/pdf/pdf-storage.js';
import { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  SignatureApplyResult,
  SignatureDocumentBuild,
  SignatureEvidence,
  SignatureRefreshDecision,
  SignatureSubjectHandler,
} from '../signature/signature-subject-handler.js';
import { SignatureSubjectHandlerRegistry } from '../signature/signature-subject-handler.js';
import { WorkshopEstimateApprovalService } from './workshop-estimate-approval.service.js';
import { ESTIMATE_APPROVAL_ERRORS } from './public-estimate-approval/public-estimate-approval.constants.js';
import {
  isOnlineOrderAllowed,
  ONLINE_ORDER_FACTS_SELECT,
} from './workshop-estimate-online-order.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';
import { queueEstimateSignatureLinkInTx } from './workshop-estimate-signature-email.js';
import { buildEstimateSignatureFolder } from './workshop-estimate-signature-payload.js';

const VERSION_SELECT = {
  id: true,
  status: true,
  valid_until: true,
  snapshot: true,
  pdf_storage_bucket: true,
  pdf_storage_key: true,
  pdf_archive_generation: true,
  pdf_sha256: true,
  pdf_generated_at: true,
  pdf_generation_error: true,
  estimate: { select: { estimate_number: true } },
} satisfies Prisma.WorkshopEstimateVersionSelect;

/**
 * The estimate side of the signature core (ADR-0049 §1, §3.1, §5.3): builds the folder payload from the archived KVA
 * PDF, applies a signature as an approval of the version, and cancels a request whose version ran out before the
 * folder was signed.
 */
@Injectable()
export class EstimateSignatureHandler
  implements SignatureSubjectHandler, OnModuleInit
{
  readonly kind = 'WORKSHOP_ESTIMATE' as const;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PdfStorage) private readonly storage: PdfStorage,
    @Inject(WorkshopEstimateApprovalService)
    private readonly approvals: WorkshopEstimateApprovalService,
    @Inject(NotificationOutboxService)
    private readonly outbox: NotificationOutboxService,
    @Inject(SignatureSubjectHandlerRegistry)
    private readonly registry: SignatureSubjectHandlerRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  /**
   * AUT-3885: a private customer who was never in the shop gets no remote order, so no signing link. The tablet
   * stays open: signing on it happens at the counter.
   */
  async assertMayCreate(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      workshopEstimateVersionId?: string;
      channel: SignatureRequestChannel;
    },
  ): Promise<void> {
    if (input.channel === 'TABLET') return;
    const version = await tx.workshopEstimateVersion.findFirstOrThrow({
      where: {
        id: input.workshopEstimateVersionId,
        tenant_id: input.tenantId,
      },
      select: {
        snapshot: true,
        estimate: {
          select: { workshop_order: { select: ONLINE_ORDER_FACTS_SELECT } },
        },
      },
    });
    const { customer } =
      version.snapshot as unknown as WorkshopEstimateSnapshot;
    if (!isOnlineOrderAllowed(customer.type, version.estimate.workshop_order)) {
      throw new ConflictException(ESTIMATE_APPROVAL_ERRORS.remoteOnly);
    }
  }

  async buildDocument(
    request: SignatureRequest,
  ): Promise<SignatureDocumentBuild> {
    const version = await this.loadVersion(request);
    if (!version) return { state: 'FAILED', errorCode: 'ESTIMATE_NOT_FOUND' };
    if (version.status !== WorkshopEstimateStatus.SENT) {
      return { state: 'FAILED', errorCode: 'ESTIMATE_NOT_OPEN' };
    }
    const archive = readArchive(version);
    if (!archive) {
      // A render that failed will not heal by waiting; one still in the queue will (ADR-0049 §3.2).
      return version.pdf_generation_error
        ? { state: 'FAILED', errorCode: 'ESTIMATE_PDF_FAILED' }
        : { state: 'NOT_READY' };
    }
    const bytes = await this.readPdf(version, archive);
    if (!bytes) return { state: 'FAILED', errorCode: 'DOCUMENT_HASH_MISMATCH' };
    return {
      state: 'READY',
      payload: buildEstimateSignatureFolder({
        request,
        snapshot: version.snapshot,
        estimateNumber: version.estimate.estimate_number,
        pdf: bytes,
      }),
    };
  }

  /** The archive is read with its SHA-256 pinned: a changed object never reaches autosign. */
  private async readPdf(
    version: VersionRow,
    archive: Archive,
  ): Promise<Buffer | null> {
    try {
      const object = await this.storage.readImmutableObjectGeneration({
        bucket: archive.bucket,
        key: archive.key,
        generation: archive.generation,
        expectedSha256: archive.sha256,
        validateMetadata: (metadata) =>
          metadata.workshop_estimate_version_id === version.id,
      });
      return object.body;
    } catch (error) {
      if (
        error instanceof InternalServerErrorException &&
        /checksum|metadata/i.test(error.message)
      ) {
        return null;
      }
      throw error;
    }
  }

  applySigned(
    tx: Prisma.TransactionClient,
    request: SignatureRequest,
    evidence: SignatureEvidence,
  ): Promise<SignatureApplyResult> {
    return this.approvals.recordSignatureDecisionInTx(tx, request, evidence);
  }

  queueSigningLink(
    tx: Prisma.TransactionClient,
    request: SignatureRequest,
    input: { signingUrl: string; reminder: boolean; now: Date },
  ): Promise<string | null> {
    return queueEstimateSignatureLinkInTx(tx, this.outbox, request, input);
  }

  /**
   * After a single-folder refresh showed the folder not signed: a version past `valid_until` can no longer take the
   * signature, so the request is cancelled (`ESTIMATE_EXPIRED`). The lazy expiry itself never cancels (ADR-0049 §4).
   */
  async afterRefresh(
    request: SignatureRequest,
    now: Date,
  ): Promise<SignatureRefreshDecision> {
    const version = await this.prisma.workshopEstimateVersion.findFirst({
      where: {
        id: request.workshop_estimate_version_id ?? '',
        tenant_id: request.tenant_id,
      },
      select: { valid_until: true },
    });
    const past =
      version?.valid_until != null &&
      version.valid_until.getTime() <= now.getTime();
    return past
      ? { action: 'CANCEL', reason: 'ESTIMATE_EXPIRED' }
      : { action: 'KEEP' };
  }

  private loadVersion(request: SignatureRequest) {
    return this.prisma.workshopEstimateVersion.findFirst({
      where: {
        id: request.workshop_estimate_version_id ?? '',
        tenant_id: request.tenant_id,
      },
      select: VERSION_SELECT,
    });
  }
}

type VersionRow = Prisma.WorkshopEstimateVersionGetPayload<{
  select: typeof VERSION_SELECT;
}>;
type Archive = {
  bucket: string;
  key: string;
  generation: string;
  sha256: string;
};

function readArchive(version: VersionRow): Archive | null {
  if (
    !version.pdf_storage_bucket ||
    !version.pdf_storage_key ||
    !version.pdf_archive_generation ||
    !version.pdf_sha256 ||
    !version.pdf_generated_at
  ) {
    return null;
  }
  return {
    bucket: version.pdf_storage_bucket,
    key: version.pdf_storage_key,
    generation: version.pdf_archive_generation,
    sha256: version.pdf_sha256,
  };
}
