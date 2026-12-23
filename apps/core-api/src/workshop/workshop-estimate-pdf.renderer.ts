import { Injectable } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { brandRenderInputUnavailable } from '../invoices/invoice-pdf-branding.helpers.js';
import { toPreviewPages } from '../pdf-typst/typst-preview.js';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import {
  buildWorkshopEstimateDocument,
  type WorkshopEstimateDocumentInput,
} from './workshop-estimate-pdf.document.js';

export type WorkshopEstimateRenderInput = Omit<
  WorkshopEstimateDocumentInput,
  'draft'
>;

@Injectable()
export class WorkshopEstimatePdfRenderer {
  constructor(private readonly renderer: TypstRenderer) {}

  async render(input: WorkshopEstimateRenderInput): Promise<Buffer> {
    const job = this.buildJob(input);
    return Sentry.startSpan(
      { name: 'Render Workshop Estimate PDF', op: 'pdf.render' },
      () => this.renderer.render(job),
    );
  }

  /** The draft as the customer would see it: the same template, as PNG pages with a watermark. */
  async renderDraftPages(
    input: WorkshopEstimateRenderInput,
  ): Promise<string[]> {
    const job = this.buildJob({ ...input, draft: true });
    return toPreviewPages(await this.renderer.renderPages(job));
  }

  private buildJob(input: WorkshopEstimateDocumentInput) {
    if (input.snapshot.branding.logo && !input.logoPng) {
      throw brandRenderInputUnavailable();
    }
    return {
      tenantId: input.tenantId,
      ...buildWorkshopEstimateDocument(input),
    };
  }
}
