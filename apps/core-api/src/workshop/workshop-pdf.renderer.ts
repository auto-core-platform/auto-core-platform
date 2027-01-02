import { Injectable } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { resolveBrandingLogoDataUrl } from '../invoices/invoice-pdf-render-inputs.helpers.js';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import type { TypstDocument } from '../pdf-typst/typst-document.js';
import type { InvoiceSnapshot } from '../invoices/invoice-snapshot.js';
import {
  buildWorkshopCheckInProtocolDocument,
  type WorkshopCheckInProtocolInput,
} from './workshop-check-in-protocol.document.js';
import {
  buildWorkshopOrderDocument,
  type WorkshopDocumentOptions,
} from './workshop-pdf.document.js';
import type { WorkshopOrderForPdf } from './workshop-pdf.types.js';
import {
  buildRepairOrderDocument,
  type RepairOrderDocumentInput,
} from './workshop-repair-order.document.js';

@Injectable()
export class WorkshopPdfRenderer {
  constructor(private readonly renderer: TypstRenderer) {}

  async render(
    order: WorkshopOrderForPdf,
    options: Omit<WorkshopDocumentOptions, 'issuedAt'>,
  ): Promise<Buffer> {
    assertFrozenLogo(options);
    const document = await buildWorkshopOrderDocument(order, {
      ...options,
      issuedAt: new Date(),
    });
    return this.print(options.tenantId, document);
  }

  /** The customer copy of a signed check-in (AUT-3907). */
  async renderCheckInProtocol(
    input: WorkshopCheckInProtocolInput,
  ): Promise<Buffer> {
    assertFrozenLogo(input);
    const document = await buildWorkshopCheckInProtocolDocument(input);
    return this.print(input.tenantId, document);
  }

  /** The repair order, signed or as the sheet to sign (AUT-4909). */
  async renderRepairOrder(input: RepairOrderDocumentInput): Promise<Buffer> {
    assertFrozenLogo(input);
    return this.print(input.tenantId, buildRepairOrderDocument(input));
  }

  private print(tenantId: string, document: TypstDocument): Promise<Buffer> {
    return Sentry.startSpan(
      { name: 'Render Workshop PDF', op: 'pdf.render' },
      () => this.renderer.render({ tenantId, ...document }),
    );
  }
}

/** Fails closed (422) when the frozen logo bytes are missing or do not match. */
function assertFrozenLogo(options: {
  branding?: InvoiceSnapshot['branding'];
  logoPng?: Buffer;
}): void {
  if (options.branding) {
    resolveBrandingLogoDataUrl(options.branding, options.logoPng);
  }
}
