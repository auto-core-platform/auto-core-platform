import { Injectable } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import {
  buildInvoiceDocument,
  type InvoiceDocumentOptions,
} from './invoice-pdf.document.js';
import type { InvoiceSnapshot } from './invoice-snapshot.js';

@Injectable()
export class InvoicePdfRenderer {
  constructor(private readonly typst: TypstRenderer) {}

  async render(
    tenantId: string,
    snapshot: InvoiceSnapshot,
    assets: Omit<InvoiceDocumentOptions, 'tenantId'> = {},
  ): Promise<Buffer> {
    const document = buildInvoiceDocument(snapshot, { tenantId, ...assets });
    return Sentry.startSpan({ name: 'Render PDF', op: 'pdf.render' }, () =>
      this.typst.render({ tenantId, ...document }),
    );
  }
}
