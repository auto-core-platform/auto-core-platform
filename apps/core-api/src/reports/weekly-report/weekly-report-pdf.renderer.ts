import { Injectable } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import type { WeeklyReportData } from './weekly-report-data.service.js';
import { buildWeeklyReportDocument } from './weekly-report-pdf.document.js';

@Injectable()
export class WeeklyReportPdfRenderer {
  constructor(private readonly typst: TypstRenderer) {}

  async render(
    tenantId: string,
    data: WeeklyReportData,
    logoPng?: Buffer,
  ): Promise<Buffer> {
    return Sentry.startSpan(
      { name: 'Render Weekly Report PDF', op: 'pdf.render' },
      () =>
        this.typst.render({
          tenantId,
          ...buildWeeklyReportDocument(tenantId, data, new Date(), logoPng),
        }),
    );
  }
}
