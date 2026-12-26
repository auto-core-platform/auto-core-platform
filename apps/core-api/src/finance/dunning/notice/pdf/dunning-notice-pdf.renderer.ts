import { Injectable } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { TypstRenderer } from '../../../../pdf-typst/typst-renderer.js';
import type { DunningNoticeSnapshot } from '../dunning-notice.snapshot.js';
import { buildDunningNoticeDocument } from './dunning-notice-pdf.document.js';

@Injectable()
export class DunningNoticePdfRenderer {
  constructor(private readonly typst: TypstRenderer) {}

  async render(
    tenantId: string,
    snapshot: DunningNoticeSnapshot,
    logoPng?: Buffer,
  ): Promise<Buffer> {
    const document = buildDunningNoticeDocument(snapshot, {
      tenantId,
      logoPng,
    });
    return Sentry.startSpan(
      { name: 'Render Dunning Notice PDF', op: 'pdf.render' },
      () => this.typst.render({ tenantId, ...document }),
    );
  }
}
