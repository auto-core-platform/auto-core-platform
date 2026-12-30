import { customerNameWithContact } from '../../common/format/customer-name.js';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { DisplayLanguage } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { CloudTasksService, PdfStorage } from '../../common/index.js';
import { enqueueOrGeneratePdf } from '../../common/pdf/pdf-generation-dispatch.js';
import {
  loadTenantDefaultLocale,
  resolveCustomerDocumentLanguage,
} from '../../common/i18n/customer-document-language.js';
import { resolvePdfStorageBucket } from '../../common/pdf/pdf-bucket.js';
import { renderAndUploadPdf } from '../../common/pdf/pdf-render-upload.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { DocumentBrandingAssetStorage } from '../../document-branding/document-branding-asset-storage.js';
import { resolveLegalEntityBrandingAndLogo } from '../../invoices/invoice-pdf-branding.helpers.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { reencodeCheckInSignaturePng } from '../../workshop/workshop-check-in-signature-upload.js';
import {
  assertTyreStorageRead,
  assertTyreStorageWrite,
} from '../tyre-storage-access.js';
import {
  publishTyreReceiptIfUnset,
  publishTyreReceiptObject,
  readTyreReceiptSignatureObject,
  tyreReceiptPdfKey,
  tyreReceiptSignatureKey,
} from './tyre-receipt.archive.js';
import {
  TYRE_RECEIPT_ACKNOWLEDGEMENT_VERSION,
  TYRE_RECEIPT_LEGAL_VERSION,
} from './tyre-receipt.constants.js';
import type {
  TyreReceiptResponseDto,
  TyreReceiptSignatureResponseDto,
} from './tyre-receipt.dto.js';
import {
  tyreReceiptAcknowledgementText,
  type TyreReceiptData,
} from './tyre-receipt.content.js';
import { TyreReceiptLegalConfig } from './tyre-receipt.legal-config.js';
import { lowestTreadMm } from './tyre-receipt.min-tread.js';
import { TyreReceiptRenderer } from './tyre-receipt.renderer.js';

const EVENT_SELECT = {
  id: true,
  tenant_id: true,
  event_type: true,
  occurred_at: true,
  odometer: true,
  note: true,
  bin_label: true,
  receipt_pdf_storage_bucket: true,
  receipt_pdf_storage_key: true,
  receipt_pdf_sha256: true,
  receipt_pdf_generated_at: true,
  receipt_legal_version: true,
  signed_by_name: true,
  signed_at: true,
  signature_storage_key: true,
  acknowledgement_text: true,
  to_location: { select: { code: true } },
  employee: { select: { name: true } },
  tyre_set: {
    select: {
      label: true,
      season: true,
      rim_type: true,
      tyre_count: true,
      customer: {
        select: {
          company_name: true,
          type: true,
          first_name: true,
          last_name: true,
          preferred_language: true,
        },
      },
      vehicle: {
        select: { plate: true, make: true, model: true, vin: true },
      },
      site_id: true,
      site: { select: { legal_entity_id: true } },
    },
  },
} as const;

@Injectable()
export class TyreReceiptService {
  private readonly logger = new Logger(TyreReceiptService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly storage: PdfStorage,
    private readonly cloudTasks: CloudTasksService,
    private readonly renderer: TyreReceiptRenderer,
    private readonly legalConfig: TyreReceiptLegalConfig,
    @Optional() private readonly brandingStorage?: DocumentBrandingAssetStorage,
  ) {}

  /**
   * Request the receipt (idempotent). Deployed environments queue it for the PDF worker;
   * dev and test render inline.
   */
  async requestGeneration(
    tyreSetId: string,
    eventId: string,
    params: { targetBaseUrl: string },
  ): Promise<TyreReceiptResponseDto> {
    assertTyreStorageWrite(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertReceiptsEnabled(tenantId);
    const siteId = await this.siteContext.getSiteId();
    const event = await this.findCheckInEvent(tenantId, eventId, {
      tyreSetId,
      siteId,
    });
    this.assertLegalBundle();
    if (event.receipt_pdf_sha256) return toReceiptResponse(event);

    const outcome = await enqueueOrGeneratePdf({
      kind: 'tyre-receipt',
      resourceId: event.id,
      resourceName: 'tyre receipt',
      tenantId,
      targetBaseUrl: params.targetBaseUrl,
      cloudTasks: this.cloudTasks,
      nodeEnv: process.env.NODE_ENV,
      logger: this.logger,
      clearError: () => Promise.resolve(),
      generateInline: () => this.generateNow(event.id, tenantId),
      storeEnqueueError: () => Promise.resolve(),
    });
    if (outcome.mode === 'enqueued') {
      return {
        eventId: event.id,
        receiptNo: receiptNumber(event.id),
        status: 'PENDING',
        sha256: null,
        generatedAt: null,
        legalVersion: null,
        signed: event.signature_storage_key !== null,
      };
    }
    return outcome.result;
  }

  /** Render, upload and freeze. Runs in the PDF worker; no user context. */
  async generateNow(
    eventId: string,
    tenantId?: string,
  ): Promise<TyreReceiptResponseDto> {
    const resolvedTenantId =
      tenantId ?? (await this.tenantContext.getTenantId());
    await this.assertReceiptsEnabled(resolvedTenantId);
    const event = await this.findCheckInEvent(resolvedTenantId, eventId);
    this.assertLegalBundle();
    if (event.receipt_pdf_sha256) return toReceiptResponse(event);

    const bucket = resolvePdfStorageBucket();
    const upload = await this.renderAndPublish(resolvedTenantId, event, bucket);
    await this.prisma.$transaction((tx) =>
      publishTyreReceiptIfUnset(tx, {
        tenantId: resolvedTenantId,
        eventId: event.id,
        bucket,
        key: upload.key,
        sha256: upload.sha256,
        generatedAt: new Date(),
        legalVersion: TYRE_RECEIPT_LEGAL_VERSION,
        signature: {
          storageKey: event.signature_storage_key,
          signedByName: event.signed_by_name,
          signedAt: event.signed_at,
        },
      }),
    );
    const stored = await this.findCheckInEvent(resolvedTenantId, eventId);
    if (!stored.receipt_pdf_sha256) {
      throw new ConflictException({
        code: 'TYRE_SET_STATE_CHANGED',
        message: 'Receipt changed concurrently. Please retry.',
      });
    }
    return toReceiptResponse(stored);
  }

  private async renderAndPublish(
    tenantId: string,
    event: Awaited<ReturnType<TyreReceiptService['findCheckInEvent']>>,
    bucket: string,
  ): Promise<{ key: string; sha256: string }> {
    const locale = await this.resolveLocale(tenantId, event);
    const { branding, logoPng } = await resolveLegalEntityBrandingAndLogo(
      this.prisma,
      this.brandingStorage,
      tenantId,
      event.tyre_set.site.legal_entity_id,
    );
    const data = await this.buildReceiptData(tenantId, event, bucket);
    let published = { key: '', sha256: '' };
    await renderAndUploadPdf({
      render: () =>
        this.renderer.render(tenantId, data, {
          documentLocale: locale,
          branding,
          logoPng,
        }),
      upload: async (pdf) => {
        published = await publishTyreReceiptObject({
          storage: this.storage,
          bucket,
          tenantId,
          eventId: event.id,
          key: tyreReceiptPdfKey(tenantId, event.id, signatureState(event)),
          kind: 'TYRE_RECEIPT',
          body: pdf,
          contentType: 'application/pdf',
        });
        return { bucket, key: published.key, etag: null };
      },
    });
    return published;
  }

  async download(
    tyreSetId: string,
    eventId: string,
  ): Promise<{
    stream: Readable;
    filename: string;
    contentLength: number | null;
  }> {
    assertTyreStorageRead(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertReceiptsEnabled(tenantId);
    const event = await this.findScopedCheckInEvent(
      tenantId,
      tyreSetId,
      eventId,
    );
    if (!event.receipt_pdf_storage_key) {
      throw new NotFoundException('Receipt has not been generated');
    }
    const pdf = await this.storage.getPdfStream({
      bucket: event.receipt_pdf_storage_bucket ?? undefined,
      key: event.receipt_pdf_storage_key,
    });
    return {
      stream: pdf.stream,
      filename: `einlagerungsschein-${receiptNumber(event.id)}.pdf`,
      contentLength: pdf.contentLength,
    };
  }

  /** Optional customer signature; only before the receipt is frozen. */
  async addSignature(
    tyreSetId: string,
    eventId: string,
    signerName: string,
    signaturePng: Buffer | undefined,
  ): Promise<TyreReceiptSignatureResponseDto> {
    assertTyreStorageWrite(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertReceiptsEnabled(tenantId);
    const event = await this.findScopedCheckInEvent(
      tenantId,
      tyreSetId,
      eventId,
    );
    this.assertLegalBundle();
    if (event.receipt_pdf_sha256) throw frozenError();

    const png = await this.normalizeSignature(signaturePng);
    const sha = createHash('sha256').update(png).digest('hex');
    const bucket = resolvePdfStorageBucket();
    const stored = await publishTyreReceiptObject({
      storage: this.storage,
      bucket,
      tenantId,
      eventId: event.id,
      key: tyreReceiptSignatureKey(tenantId, event.id, sha),
      kind: 'TYRE_RECEIPT_SIGNATURE',
      body: png,
      contentType: 'image/png',
    });
    const locale = await this.resolveLocale(tenantId, event);
    const signedAt = new Date();
    const { count } = await this.prisma.tyreSetEvent.updateMany({
      where: {
        tenant_id: tenantId,
        id: event.id,
        event_type: 'CHECK_IN',
        receipt_pdf_sha256: null,
      },
      data: {
        signed_by_name: signerName.trim(),
        signed_at: signedAt,
        signature_storage_key: stored.key,
        acknowledgement_version: TYRE_RECEIPT_ACKNOWLEDGEMENT_VERSION,
        acknowledgement_text: tyreReceiptAcknowledgementText(locale),
      },
    });
    if (count === 0) throw frozenError();
    return {
      eventId: event.id,
      signed: true,
      signedAt: signedAt.toISOString(),
      acknowledgementVersion: TYRE_RECEIPT_ACKNOWLEDGEMENT_VERSION,
    };
  }

  private async normalizeSignature(raw: Buffer | undefined): Promise<Buffer> {
    try {
      if (!raw) throw new Error('missing signature image');
      return await reencodeCheckInSignaturePng(raw);
    } catch {
      throw new UnprocessableEntityException({
        code: 'TYRE_RECEIPT_SIGNATURE_INVALID',
      });
    }
  }

  private async assertReceiptsEnabled(tenantId: string): Promise<void> {
    const settings = await this.prisma.tyreStorageSettings.findFirst({
      where: { tenant_id: tenantId },
      select: { tyre_storage_receipt_enabled: true },
    });
    if (!settings?.tyre_storage_receipt_enabled) {
      throw new NotFoundException('Tyre storage receipt is not enabled');
    }
  }

  private assertLegalBundle(): void {
    if (this.legalConfig.configuredVersion() !== TYRE_RECEIPT_LEGAL_VERSION) {
      throw new ConflictException({
        code: 'TYRE_RECEIPT_LEGAL_TEXT_MISSING',
        message:
          'Die Rechtstexte für den Einlagerungsschein sind nicht eingerichtet. Bitte wenden Sie sich an den Support.',
      });
    }
  }

  private async findScopedCheckInEvent(
    tenantId: string,
    tyreSetId: string,
    eventId: string,
  ) {
    const siteId = await this.siteContext.getSiteId();
    return this.findCheckInEvent(tenantId, eventId, { tyreSetId, siteId });
  }

  private async findCheckInEvent(
    tenantId: string,
    eventId: string,
    scope?: { tyreSetId: string; siteId: string },
  ) {
    const event = await this.prisma.tyreSetEvent.findFirst({
      where: {
        id: eventId,
        tenant_id: tenantId,
        ...(scope
          ? {
              tyre_set_id: scope.tyreSetId,
              tyre_set: { site_id: scope.siteId },
            }
          : {}),
      },
      select: EVENT_SELECT,
    });
    if (!event || event.event_type !== 'CHECK_IN') {
      throw new NotFoundException('Check-in event not found');
    }
    return event;
  }

  private async resolveLocale(
    tenantId: string,
    event: Awaited<ReturnType<TyreReceiptService['findCheckInEvent']>>,
  ): Promise<DisplayLanguage> {
    const tenantDefault = await loadTenantDefaultLocale(this.prisma, tenantId);
    return resolveCustomerDocumentLanguage(
      event.tyre_set.customer,
      tenantDefault,
    );
  }

  private async buildReceiptData(
    tenantId: string,
    event: Awaited<ReturnType<TyreReceiptService['findCheckInEvent']>>,
    bucket: string,
  ): Promise<TyreReceiptData> {
    // Event-linked measurement only: never the set's latest or current values.
    const measurement = await this.prisma.tyreMeasurement.findFirst({
      where: {
        tenant_id: tenantId,
        site_id: event.tyre_set.site_id,
        tyre_set_event_id: event.id,
      },
      orderBy: [{ measured_at: 'desc' }, { id: 'desc' }],
      include: {
        wheels: {
          where: { tenant_id: tenantId },
          orderBy: { position: 'asc' },
        },
      },
    });
    const { customer, vehicle, label, season, rim_type, tyre_count } =
      event.tyre_set;
    const signature = await this.loadSignature(tenantId, event, bucket);
    return {
      receiptNo: receiptNumber(event.id),
      occurredAt: event.occurred_at,
      customerName: customerNameWithContact(customer),
      vehicle: vehicle
        ? {
            plate: vehicle.plate,
            makeModel: `${vehicle.make} ${vehicle.model}`.trim(),
            vin: vehicle.vin,
          }
        : null,
      set: { label, season, rimType: rim_type, tyreCount: tyre_count },
      wheels: (measurement?.wheels ?? []).map((wheel) => ({
        position: wheel.position,
        tyre: [wheel.brand, wheel.model].filter(Boolean).join(' '),
        size: wheel.size ?? '',
        dot: wheel.dot ?? '',
        lowestTreadMm: lowestTreadMm(wheel),
      })),
      conditionNotes: event.note,
      storage:
        [event.to_location?.code, event.bin_label]
          .filter(Boolean)
          .join(' · ') || null,
      odometerKm: event.odometer,
      employeeName: event.employee?.name ?? null,
      signature,
    };
  }

  private async loadSignature(
    tenantId: string,
    event: Awaited<ReturnType<TyreReceiptService['findCheckInEvent']>>,
    bucket: string,
  ): Promise<TyreReceiptData['signature']> {
    if (
      !event.signature_storage_key ||
      !event.signed_by_name ||
      !event.signed_at ||
      !event.acknowledgement_text
    ) {
      return null;
    }
    const png = await readTyreReceiptSignatureObject({
      storage: this.storage,
      bucket,
      tenantId,
      eventId: event.id,
      key: event.signature_storage_key,
    });
    return {
      signerName: event.signed_by_name,
      signedAt: event.signed_at,
      acknowledgementText: event.acknowledgement_text,
      pngDataUrl: `data:image/png;base64,${png.toString('base64')}`,
    };
  }
}

/** Everything the signature block prints; a change must yield a new PDF key. */
function signatureState(event: {
  signature_storage_key: string | null;
  signed_by_name: string | null;
  signed_at: Date | null;
}): string | null {
  if (!event.signature_storage_key) return null;
  return [
    event.signature_storage_key,
    event.signed_by_name,
    event.signed_at?.toISOString(),
  ].join('|');
}

function receiptNumber(eventId: string): string {
  return `ES-${eventId.slice(0, 8).toUpperCase()}`;
}

function frozenError(): ConflictException {
  return new ConflictException({ code: 'TYRE_RECEIPT_FROZEN' });
}

function toReceiptResponse(event: {
  id: string;
  receipt_pdf_sha256: string | null;
  receipt_pdf_generated_at: Date | null;
  receipt_legal_version: string | null;
  signature_storage_key: string | null;
}): TyreReceiptResponseDto {
  if (
    !event.receipt_pdf_sha256 ||
    !event.receipt_pdf_generated_at ||
    !event.receipt_legal_version
  ) {
    throw new Error('Frozen receipt row is incomplete');
  }
  return {
    eventId: event.id,
    receiptNo: receiptNumber(event.id),
    status: 'READY',
    sha256: event.receipt_pdf_sha256,
    generatedAt: event.receipt_pdf_generated_at.toISOString(),
    legalVersion: event.receipt_legal_version,
    signed: event.signature_storage_key !== null,
  };
}
