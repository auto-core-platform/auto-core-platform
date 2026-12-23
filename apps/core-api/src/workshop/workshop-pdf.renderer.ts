import { Injectable } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { resolveBrandingLogoDataUrl } from '../invoices/invoice-pdf-render-inputs.helpers.js';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import {
  buildWorkshopOrderDocument,
  type WorkshopDocumentOptions,
} from './workshop-pdf.document.js';
import type { WorkshopOrderForPdf } from './workshop-pdf.types.js';

@Injectable()
export class WorkshopPdfRenderer {
  constructor(private readonly renderer: TypstRenderer) {}

  async render(
    order: WorkshopOrderForPdf,
    options: Omit<WorkshopDocumentOptions, 'issuedAt'>,
  ): Promise<Buffer> {
    // Fails closed (422) when the frozen logo bytes are missing or do not match.
    if (options.branding) {
      resolveBrandingLogoDataUrl(options.branding, options.logoPng);
    }
    const document = await buildWorkshopOrderDocument(order, {
      ...options,
      issuedAt: new Date(),
    });
    return Sentry.startSpan(
      { name: 'Render Workshop PDF', op: 'pdf.render' },
      () => this.renderer.render({ tenantId: options.tenantId, ...document }),
    );
  }
}
