import { Injectable, NotFoundException } from '@nestjs/common';
import { InvoiceStatus } from '@prisma/client';
import { resolveLocalizedDocumentLocale } from '../common/i18n/pdf-resource-bundle.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { INVOICE_ITEM_LINE_ORDER } from '../sales/helpers/document-line-order.js';
import { resolveInvoiceOwnershipFromSource } from './invoice-ownership.resolver.js';
import { SiteContextService } from '../site/site-context.service.js';
import { InvoicePdfRenderer } from './invoice-pdf.renderer.js';
import { InvoiceSnapshotCommitService } from './invoice-snapshot-commit.service.js';
import { toRenderableInvoiceSnapshot } from './invoice-snapshot-render.adapter.js';
import { resolveInvoiceSnapshot } from './invoice-snapshot.resolver.js';
import type { InvoiceSnapshot } from './invoice-snapshot.js';

export interface InvoicePreview {
  html: string;
  draft: boolean;
}

const WATERMARK_CSS = `
<style>
  .invoice-preview-watermark {
    position: fixed; top: 45%; left: 0; right: 0; text-align: center;
    font: 700 96px sans-serif; letter-spacing: 12px; color: rgba(160, 160, 160, 0.28);
    transform: rotate(-30deg); pointer-events: none; z-index: 1000;
  }
</style>`;

export function applyDraftWatermark(html: string, label: string): string {
  const mark = `${WATERMARK_CSS}<div class="invoice-preview-watermark">${label}</div>`;
  return html.includes('</body>')
    ? html.replace('</body>', `${mark}</body>`)
    : `${html}${mark}`;
}

/**
 * The customer document before and after issuing, rendered by the PDF layout. A draft is built from its current
 * lines and watermarked; nothing is stored: no number, snapshot, archive or PDF pointer changes.
 */
@Injectable()
export class InvoicePreviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly renderer: InvoicePdfRenderer,
    private readonly snapshotCommit: InvoiceSnapshotCommitService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async getPreview(invoiceId: string): Promise<InvoicePreview> {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const invoice = await this.prisma.client.invoice.findFirst({
      where: {
        id: invoiceId,
        tenant_id: tenantId,
        site_id: { in: authorizedSiteIds },
      },
      select: { id: true, status: true, invoice_number: true, snapshot: true },
    });
    if (!invoice) {
      throw new NotFoundException('Invoice not found');
    }

    if (invoice.status !== InvoiceStatus.DRAFT) {
      const snapshot = await resolveInvoiceSnapshot(
        this.prisma,
        invoice.id,
        invoice.snapshot,
        tenantId,
      );
      const html = await this.renderer.renderHtml(
        snapshot,
        snapshot.invoice_number ?? snapshot.id,
      );
      return { html, draft: false };
    }

    const snapshot = await this.buildDraftSnapshot(
      invoice.id,
      tenantId,
      authorizedSiteIds,
    );
    const html = await this.renderer.renderHtml(snapshot, '');
    return {
      html: applyDraftWatermark(html, watermarkLabel(snapshot)),
      draft: true,
    };
  }

  private async buildDraftSnapshot(
    invoiceId: string,
    tenantId: string,
    authorizedSiteIds: string[],
  ): Promise<InvoiceSnapshot> {
    return this.prisma.$transaction(async (tx) => {
      const draft = await tx.invoice.findFirst({
        where: { id: invoiceId, tenant_id: tenantId },
        include: {
          items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] },
          customer: true,
          vehicle: true,
          workshop_order: true,
        },
      });
      if (!draft) {
        throw new NotFoundException('Invoice not found');
      }
      // Read-only: ownership is resolved without the issuance lock chain (legal entity, sites, finance settings,
      // source order, invoice row, brand logo). The preview must neither write nor serialize with issuing.
      const ownership = await resolveInvoiceOwnershipFromSource(
        tx,
        tenantId,
        authorizedSiteIds,
        draft,
      );
      const prepared = await this.snapshotCommit.prepareV2Snapshot({
        tx,
        tenantId,
        invoice: draft,
        invoiceNumber: '',
        lockInvoiceRow: false,
        lockLogo: false,
        commitmentContext: {
          tenantId,
          sourceIdentity: draft,
          authorizedSiteIds,
          ownership,
          // AUT-3315: the preview shows the document as it would be issued now.
          issueDate: new Date(),
        },
      });
      const renderable = toRenderableInvoiceSnapshot(
        prepared.snapshot,
        null,
        draft.id,
      );
      if (!renderable) {
        throw new NotFoundException('Invoice preview is not available');
      }
      return renderable;
    });
  }
}

function watermarkLabel(snapshot: InvoiceSnapshot): string {
  return resolveLocalizedDocumentLocale(snapshot)?.startsWith('en')
    ? 'DRAFT'
    : 'ENTWURF';
}
