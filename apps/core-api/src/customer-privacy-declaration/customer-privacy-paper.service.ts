import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type {
  Customer,
  Prisma,
  PrivacyDeclarationTemplateVersion,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { findErasedCustomerIds } from '../audit/audit-erased-customers.js';
import { resolvePdfStorageBucket } from '../common/pdf/pdf-bucket.js';
import { PdfStorage } from '../common/pdf/pdf-storage.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  assertCustomerInTenant,
  resolveConsentActorMemberId,
  resolveControllerLegalEntityId,
} from '../customer-consent/customer-consent.controller-context.js';
import { consentProofRetainUntil } from '../customer-consent/customer-consent-retention.helpers.js';
import {
  CustomerConsentSignatureLedgerService,
  type SignatureConsentChoice,
} from '../customer-consent/customer-consent-signature-ledger.service.js';
import { CustomerConsentService } from '../customer-consent/customer-consent.service.js';
import { getErrorCode } from '../invoices/invoice-pdf-archive.helpers.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  assertPurchaseDocument,
  detectPurchaseDocumentType,
  purchaseDocumentSha256,
  sanitizePurchaseDocumentFilename,
  type PurchaseDocumentType,
} from '../purchase/purchase-invoice-document.helpers.js';
import { SignatureRequestService } from '../signature/signature-request.service.js';
import { isTerminalSignatureStatus } from '../signature/signature-status.js';
import type {
  PrivacyDeclarationsResponseDto,
  RecordPaperDeclarationDto,
} from './customer-privacy-declaration.dto.js';
import { paperChoices, signingDay } from './customer-privacy-paper.helpers.js';
import { buildPrivacyDeclarationsOverview } from './privacy-declaration-overview.js';

const KIND = 'CUSTOMER_PRIVACY_DECLARATION' as const;

export type PaperUpload =
  { originalname?: string; buffer?: Buffer } | undefined;

export type StoredDocument = {
  stream: Readable;
  filename: string;
  contentType: string;
};

type Scope = {
  tenantId: string;
  controllerId: string;
  customer: Customer;
  actorMemberId: string | null;
};

type StoredScan = {
  bucket: string;
  key: string;
  sha256: string;
  filename: string;
  contentType: string;
};

/**
 * A privacy declaration signed on paper (AUT-2833): the scan, the signing date, the version and the ticked consents
 * become the same receipt and ledger entries a digital signature writes. It needs no autosign connection.
 */
@Injectable()
export class CustomerPrivacyPaperService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly storage: PdfStorage,
    private readonly consent: CustomerConsentService,
    private readonly ledger: CustomerConsentSignatureLedgerService,
    private readonly requests: SignatureRequestService,
  ) {}

  async record(
    customerId: string,
    dto: RecordPaperDeclarationDto,
    file: PaperUpload,
  ): Promise<PrivacyDeclarationsResponseDto> {
    const scope = await this.scope(customerId, dto.controllerLegalEntityId);
    const version = await this.signedVersion(scope, dto.templateVersionId);
    const day = signingDay(dto.signedOn, new Date());
    const choices = paperChoices(version.field_manifest, dto.granted ?? []);
    const actor = await this.actor();
    // Before the upload, so no new personal data is stored for an erased customer.
    await this.assertNotErased(this.prisma, scope);
    const scan = await this.storeScan(scope, file);
    await this.prisma.$transaction((tx) =>
      this.writeReceipt(tx, { scope, version, day, choices, actor, scan }),
    );
    return buildPrivacyDeclarationsOverview(
      this.prisma,
      scope.tenantId,
      scope.customer,
      [scope.controllerId],
    );
  }

  /** The published PDF to print and have signed by hand. */
  async templatePdf(
    customerId: string,
    controllerLegalEntityId: string | undefined,
  ): Promise<{ bytes: Buffer; filename: string }> {
    const { tenantId, controllerId, customer } = await this.scope(
      customerId,
      controllerLegalEntityId,
    );
    const version =
      await this.prisma.privacyDeclarationTemplateVersion.findFirst({
        where: {
          tenant_id: tenantId,
          status: 'PUBLISHED',
          template: {
            legal_entity_id: controllerId,
            customer_type: customer.type,
          },
        },
        select: { pdf_bytes: true, version_number: true },
      });
    if (!version) throw templateNotPublished();
    return {
      bytes: Buffer.from(version.pdf_bytes),
      filename: `Datenschutzerklaerung-v${version.version_number}.pdf`,
    };
  }

  /** The stored scan or photo of one paper receipt. */
  async paperDocument(
    customerId: string,
    receiptId: string,
  ): Promise<StoredDocument> {
    const tenantId = await this.tenantContext.getTenantId();
    const receipt = await this.prisma.customerPrivacyNoticeReceipt.findFirst({
      where: {
        tenant_id: tenantId,
        id: receiptId,
        customer_id: customerId,
        source: 'PAPER',
      },
    });
    if (!receipt?.paper_storage_key) {
      throw new NotFoundException('Paper declaration not found.');
    }
    await resolveConsentActorMemberId(
      this.prisma,
      this.tenantContext,
      tenantId,
      receipt.controller_legal_entity_id,
    );
    const object = await this.storage.getPdfStream({
      bucket: receipt.paper_storage_bucket ?? undefined,
      key: receipt.paper_storage_key,
    });
    return {
      stream: object.stream,
      filename: receipt.paper_filename ?? 'document',
      contentType: receipt.paper_content_type ?? 'application/octet-stream',
    };
  }

  private async scope(
    customerId: string,
    controllerLegalEntityId: string | undefined,
  ): Promise<Scope> {
    const tenantId = await this.tenantContext.getTenantId();
    await assertCustomerInTenant(this.prisma, tenantId, customerId);
    const controllerId = await resolveControllerLegalEntityId(
      this.prisma,
      tenantId,
      controllerLegalEntityId,
    );
    const actorMemberId = await resolveConsentActorMemberId(
      this.prisma,
      this.tenantContext,
      tenantId,
      controllerId,
    );
    const customer = await this.prisma.customer.findFirstOrThrow({
      where: { tenant_id: tenantId, id: customerId },
    });
    return { tenantId, controllerId, customer, actorMemberId };
  }

  /** A version the customer can have signed: published now or earlier, for this controller and customer type. */
  private async signedVersion(
    scope: Scope,
    templateVersionId: string,
  ): Promise<PrivacyDeclarationTemplateVersion> {
    const version =
      await this.prisma.privacyDeclarationTemplateVersion.findFirst({
        where: {
          tenant_id: scope.tenantId,
          id: templateVersionId,
          status: { in: ['PUBLISHED', 'RETIRED'] },
          template: {
            legal_entity_id: scope.controllerId,
            customer_type: scope.customer.type,
          },
        },
      });
    if (!version) throw templateNotPublished();
    return version;
  }

  /** The recording person; the route needs a signed-in user, so there is always one. */
  private async actor(): Promise<{ id: string; name: string }> {
    const uid = this.tenantContext.getAuthenticatedUser()?.userId;
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { firebaseUid: uid },
      select: { id: true, firstName: true, lastName: true, email: true },
    });
    const name = [user.firstName, user.lastName].filter(Boolean).join(' ');
    return { id: user.id, name: name || user.email };
  }

  private async storeScan(
    scope: Scope,
    file: PaperUpload,
  ): Promise<StoredScan> {
    const body = file?.buffer;
    assertPurchaseDocument(body);
    const type = detectPurchaseDocumentType(body);
    if (!type) {
      throw new UnsupportedMediaTypeException({
        code: 'PRIVACY_PAPER_TYPE_UNSUPPORTED',
        message: 'Only PDF, JPG and PNG files are allowed',
      });
    }
    const sha256 = purchaseDocumentSha256(body);
    const key = `privacy-declarations/${scope.tenantId}/${scope.customer.id}/paper-${sha256}.${type.extension}`;
    await this.publish(scope, key, body, type);
    return {
      bucket: resolvePdfStorageBucket(),
      key,
      sha256,
      contentType: type.contentType,
      // multer reads the multipart filename as latin1
      filename: sanitizePurchaseDocumentFilename(
        file?.originalname
          ? Buffer.from(file.originalname, 'latin1').toString('utf8')
          : undefined,
        type.extension,
      ),
    };
  }

  private async publish(
    scope: Scope,
    key: string,
    body: Buffer,
    type: PurchaseDocumentType,
  ): Promise<void> {
    try {
      await this.storage.publishImmutableObject({
        key,
        body,
        contentType: type.contentType,
        customMetadata: {
          tenant_id: scope.tenantId,
          customer_id: scope.customer.id,
          document_kind: 'PRIVACY_DECLARATION_PAPER',
        },
      });
    } catch (error) {
      // Same bytes uploaded before: the content-addressed object already exists.
      if (getErrorCode(error) !== 412) throw error;
    }
  }

  private async writeReceipt(
    tx: Prisma.TransactionClient,
    input: {
      scope: Scope;
      version: PrivacyDeclarationTemplateVersion;
      day: { suppliedAt: Date; dayStart: Date; dayEnd: Date };
      choices: SignatureConsentChoice[];
      actor: { id: string; name: string };
      scan: StoredScan;
    },
  ): Promise<void> {
    const { scope, version, day, choices, actor, scan } = input;
    const { tenantId, controllerId, customer } = scope;
    // The row lock makes two parallel saves of one scan run one after the other.
    await this.consent.ensureCommunicationStateRowInTx(
      tx,
      tenantId,
      controllerId,
      customer.id,
    );
    await this.consent.lockCommunicationState(
      tx,
      tenantId,
      controllerId,
      customer.id,
    );
    await this.assertNotErased(tx, scope);
    await this.assertNotRecorded(tx, scope, version.id, scan.sha256);
    await this.cancelOpenRequests(tx, scope, actor.id);
    const receiptId = randomUUID();
    const language = customer.preferred_language ?? 'de';
    const controller = await tx.legalEntity.findFirst({
      where: { tenant_id: tenantId, id: controllerId },
      select: { country_iso: true },
    });
    const results = await this.ledger.applyChoices(tx, {
      tenantId,
      controllerLegalEntityId: controllerId,
      customer,
      origin: { source: 'PAPER', receiptId, signingDayStart: day.dayStart },
      sentAt: day.dayEnd,
      signedAt: day.suppliedAt,
      templateVersionLabel: version.consent_text_version,
      language,
      evidence: {
        paper_receipt_id: receiptId,
        paper_sha256: scan.sha256,
        recorded_by_user_id: actor.id,
      },
      choices,
      actorMemberId: scope.actorMemberId,
    });
    const granted = results.some((result) => result.outcome === 'GRANTED');
    await tx.customerPrivacyNoticeReceipt.create({
      data: {
        id: receiptId,
        tenant_id: tenantId,
        controller_legal_entity_id: controllerId,
        customer_id: customer.id,
        template_version_id: version.id,
        notice_text_version: version.notice_text_version,
        notice_sha256: version.pdf_sha256,
        language,
        supplied_at: day.suppliedAt,
        source: 'PAPER',
        evidence: {
          paper_sha256: scan.sha256,
          fields: results.map((result) => ({ ...result })),
        },
        paper_storage_bucket: scan.bucket,
        paper_storage_key: scan.key,
        paper_sha256: scan.sha256,
        paper_filename: scan.filename,
        paper_content_type: scan.contentType,
        recorded_by_user_id: actor.id,
        recorded_by_name: actor.name,
        // Counted from the recording: an old paper must not be due for deletion as soon as it is stored.
        retain_until: granted
          ? null
          : consentProofRetainUntil(new Date(), controller?.country_iso),
      },
    });
  }

  /** A customer erased under GDPR Art. 17 gets no new declaration, as for a signature request (AUT-2818). */
  private async assertNotErased(
    db: Pick<Prisma.TransactionClient, 'auditLog'>,
    scope: Scope,
  ): Promise<void> {
    const erased = await findErasedCustomerIds(db, scope.tenantId, [
      scope.customer.id,
    ]);
    if (erased.has(scope.customer.id)) {
      throw new ConflictException({
        code: 'SIGNATURE_CUSTOMER_ERASED',
        message: 'No signed declaration for an erased customer.',
      });
    }
  }

  private async assertNotRecorded(
    tx: Prisma.TransactionClient,
    scope: Scope,
    templateVersionId: string,
    sha256: string,
  ): Promise<void> {
    const existing = await tx.customerPrivacyNoticeReceipt.findFirst({
      where: {
        tenant_id: scope.tenantId,
        customer_id: scope.customer.id,
        controller_legal_entity_id: scope.controllerId,
        template_version_id: templateVersionId,
        paper_sha256: sha256,
      },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException({
        code: 'PRIVACY_PAPER_ALREADY_RECORDED',
        message: 'This signed paper is already recorded.',
      });
    }
  }

  /** The paper replaces a request still waiting for the customer, so the card does not stay on "open". */
  private async cancelOpenRequests(
    tx: Prisma.TransactionClient,
    scope: Scope,
    actorUserId: string,
  ): Promise<void> {
    const requests = await tx.signatureRequest.findMany({
      where: {
        tenant_id: scope.tenantId,
        kind: KIND,
        customer_id: scope.customer.id,
        legal_entity_id: scope.controllerId,
      },
    });
    for (const request of requests) {
      if (isTerminalSignatureStatus(request.status)) continue;
      await this.requests.cancelInTx(tx, request, 'REPLACED', actorUserId);
    }
  }
}

function templateNotPublished(): ConflictException {
  return new ConflictException({
    code: 'PRIVACY_TEMPLATE_NOT_PUBLISHED',
    message: 'No published privacy declaration exists for this customer type.',
  });
}
