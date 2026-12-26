import { createHash } from 'node:crypto';
import {
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { Prisma } from '@prisma/client';
import { resolveSecretKek } from '../common/crypto/secret-envelope.js';
import { toRenderableCreditNoteSnapshot } from '../credit-notes/credit-note-snapshot-render.adapter.js';
import { DocumentBrandingAssetStorage } from '../document-branding/document-branding-asset-storage.js';
import {
  loadBrandLogoBytes,
  loadFrozenLogo,
} from '../invoices/invoice-pdf-branding.helpers.js';
import { InvoicePdfRenderer } from '../invoices/invoice-pdf.renderer.js';
import { hashInvoiceSnapshot } from '../invoices/invoice-snapshot-hash.js';
import { resolveInvoiceSnapshot } from '../invoices/invoice-snapshot.resolver.js';
import type { InvoiceSnapshot } from '../invoices/invoice-snapshot.js';
import { TypstRenderError } from '../pdf-typst/typst-render.error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  EInvoiceHybridCheckError,
  packageEInvoiceHybrid,
  verifyEInvoiceHybrid,
} from './e-invoice-hybrid.packager.js';
import { openEInvoiceStage, sealEInvoiceStage } from './e-invoice-stage.js';

/** The publication states in which the outbox row still waits for, or holds, the hybrid. */
const UNPUBLISHED = ['PENDING', 'RETRYABLE', 'VERIFYING'] as const;

type HybridDocument = Prisma.EInvoiceDocumentGetPayload<{
  include: { stages: true; artifacts: true };
}>;

/**
 * The quarantine rule of a failure that a retry cannot change, else null. Timeouts, an unavailable
 * renderer and storage errors answer 5xx or are no HTTP errors, so the task stays retryable.
 */
function quarantineRule(error: unknown): string | null {
  if (error instanceof EInvoiceHybridCheckError) return error.rule;
  if (!(error instanceof HttpException) || error.getStatus() >= 500) {
    return null;
  }
  return error instanceof TypstRenderError ? 'RENDER_FAILED' : 'RENDER_INPUT';
}

/**
 * Builds the ZUGFeRD hybrid of one issued document on the PDF worker (AUT-4298, ADR-0054 §6): the
 * visual part from the frozen snapshot, the XML from the staged canonical bytes. The verified bytes
 * are staged for publication. A result that contradicts the committed evidence quarantines the
 * publication, so nothing of it is ever delivered.
 */
@Injectable()
export class EInvoiceHybridService {
  private readonly logger = new Logger(EInvoiceHybridService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly renderer: InvoicePdfRenderer,
    @Optional()
    private readonly brandingStorage?: DocumentBrandingAssetStorage,
  ) {}

  /** Idempotent: a redelivered task for a staged or published hybrid does nothing. */
  async buildHybrid(tenantId: string, documentId: string): Promise<void> {
    const document = await this.prisma.eInvoiceDocument.findFirst({
      where: { id: documentId, tenant_id: tenantId },
      include: { stages: true, artifacts: true },
    });
    if (!document || document.profile_code !== 'ZUGFERD_EN16931') return;
    const present = [...document.stages, ...document.artifacts];
    if (present.some((row) => row.kind === 'HYBRID')) return;
    try {
      await this.stageHybrid(tenantId, document);
    } catch (error) {
      const rule = quarantineRule(error);
      if (!rule) throw error;
      await this.quarantine(tenantId, documentId, rule);
    }
  }

  private async stageHybrid(
    tenantId: string,
    document: HybridDocument,
  ): Promise<void> {
    const kek = resolveSecretKek();
    const stage = document.stages.find((row) => row.kind === 'XML');
    if (!kek || !stage) throw new Error('The staged XML cannot be read.');
    const xml = openEInvoiceStage({
      tenantId,
      documentId: document.id,
      kind: 'XML',
      encrypted: stage.encrypted_bytes,
      kek,
    });
    if (
      createHash('sha256').update(xml).digest('hex') !== document.xml_sha256
    ) {
      throw new EInvoiceHybridCheckError('XML_DIGEST');
    }
    const pdf = await this.renderFrozen(tenantId, document);
    const hybrid = await packageEInvoiceHybrid(pdf, xml);
    // Checked again on the exact bytes that are staged.
    await verifyEInvoiceHybrid(hybrid, xml);
    await this.store(tenantId, document.id, hybrid, kek);
  }

  private async renderFrozen(
    tenantId: string,
    document: HybridDocument,
  ): Promise<Buffer> {
    return document.invoice_id
      ? this.renderInvoice(tenantId, document, document.invoice_id)
      : this.renderCreditNote(tenantId, document);
  }

  /** The stored snapshot must be the one whose digest was committed with the number. */
  private assertFrozen(document: HybridDocument, snapshot: unknown): void {
    if (hashInvoiceSnapshot(snapshot) !== document.snapshot_sha256) {
      throw new EInvoiceHybridCheckError('SNAPSHOT_DIGEST');
    }
  }

  private async renderInvoice(
    tenantId: string,
    document: HybridDocument,
    invoiceId: string,
  ): Promise<Buffer> {
    const invoice = await this.prisma.client.invoice.findFirstOrThrow({
      where: { id: invoiceId, tenant_id: tenantId },
      select: {
        id: true,
        tenant_id: true,
        legal_entity_id: true,
        snapshot: true,
      },
    });
    this.assertFrozen(document, invoice.snapshot);
    const snapshot = await resolveInvoiceSnapshot(
      this.prisma,
      invoice.id,
      invoice.snapshot,
      tenantId,
      { showDiscount: true },
    );
    const logoPng = await loadFrozenLogo(
      this.prisma,
      this.brandingStorage,
      invoice,
      snapshot,
    );
    return this.renderer.render(tenantId, snapshot, { logoPng });
  }

  private async renderCreditNote(
    tenantId: string,
    document: HybridDocument,
  ): Promise<Buffer> {
    const note = await this.prisma.client.creditNote.findFirstOrThrow({
      where: { id: document.credit_note_id ?? '', tenant_id: tenantId },
      select: {
        id: true,
        credit_number: true,
        snapshot: true,
      },
    });
    this.assertFrozen(document, note.snapshot);
    const snapshot: InvoiceSnapshot | null = toRenderableCreditNoteSnapshot(
      note.snapshot,
      note.credit_number,
      note.id,
    );
    if (!snapshot) {
      throw new ConflictException('The credit note snapshot cannot render.');
    }
    // Only the frozen letterhead: without one the layout is neutral, never the live profile.
    const logoPng = await loadBrandLogoBytes(
      this.brandingStorage,
      snapshot.branding?.logo,
    );
    return this.renderer.render(tenantId, snapshot, { logoPng });
  }

  /** The intended bytes and their digest are durable before any upload (ADR-0054 §7). */
  private async store(
    tenantId: string,
    documentId: string,
    hybrid: Buffer,
    kek: Buffer,
  ): Promise<void> {
    const owned = { tenant_id: tenantId, document_id: documentId };
    try {
      await this.prisma.eInvoiceStage.create({
        data: {
          ...owned,
          kind: 'HYBRID',
          encrypted_bytes: sealEInvoiceStage({
            tenantId,
            documentId,
            kind: 'HYBRID',
            bytes: hybrid,
            kek,
          }),
          sha256: createHash('sha256').update(hybrid).digest('hex'),
        },
      });
    } catch (error) {
      // A concurrent delivery of the same task staged its hybrid first; that one stays.
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== 'P2002'
      ) {
        throw error;
      }
      return;
    }
    // Publish on the next pass instead of after the recheck delay.
    await this.prisma.eInvoiceDispatch.updateMany({
      where: { ...owned, operation: 'PUBLISH', state: 'PENDING' },
      data: { retry_at: null },
    });
  }

  private async quarantine(
    tenantId: string,
    documentId: string,
    rule: string,
  ): Promise<void> {
    await this.prisma.eInvoiceDispatch.updateMany({
      where: {
        tenant_id: tenantId,
        document_id: documentId,
        operation: 'PUBLISH',
        state: { in: [...UNPUBLISHED] },
      },
      data: {
        state: 'QUARANTINED',
        retry_at: null,
        lease_until: null,
        error_code: `HYBRID_${rule}`,
      },
    });
    const message = `E-invoice hybrid quarantined: document ${documentId}, rule ${rule}.`;
    this.logger.error(message);
    Sentry.captureMessage(message, 'error');
  }
}
