import { Injectable } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import { buildWarrantyClaimDocument } from './warranty-claim-pdf.document.js';
import type { WarrantyClaimPdfContent } from './warranty-claim-pdf.content.js';

@Injectable()
export class WarrantyClaimPdfRenderer {
  constructor(private readonly typst: TypstRenderer) {}

  async render(
    tenantId: string,
    content: WarrantyClaimPdfContent,
  ): Promise<Buffer> {
    return Sentry.startSpan(
      { name: 'Render warranty claim PDF', op: 'pdf.render' },
      () =>
        this.typst.render({
          tenantId,
          ...buildWarrantyClaimDocument(tenantId, content),
        }),
    );
  }
}
