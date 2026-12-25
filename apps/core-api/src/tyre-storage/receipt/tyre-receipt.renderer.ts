import { Injectable } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { resolveBrandingLogoDataUrl } from '../../invoices/invoice-pdf-render-inputs.helpers.js';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import {
  buildTyreReceiptDocument,
  type TyreReceiptDocumentOptions,
} from './tyre-receipt.document.js';
import type { TyreReceiptData } from './tyre-receipt.content.js';

@Injectable()
export class TyreReceiptRenderer {
  constructor(private readonly typst: TypstRenderer) {}

  async render(
    tenantId: string,
    data: TyreReceiptData,
    options: TyreReceiptDocumentOptions,
  ): Promise<Buffer> {
    // Fails closed when the frozen logo bytes are missing or differ from the frozen checksum.
    resolveBrandingLogoDataUrl(options.branding, options.logoPng);
    return Sentry.startSpan(
      { name: 'Render Tyre Receipt PDF', op: 'pdf.render' },
      () =>
        this.typst.render({
          tenantId,
          ...buildTyreReceiptDocument(tenantId, data, options),
        }),
    );
  }
}
