import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { VehicleSaleStatus } from '@prisma/client';
import * as Sentry from '@sentry/node';
import { brandRenderInputUnavailable } from '../../invoices/invoice-pdf-branding.helpers.js';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import { buildKaufvertragDocument } from './kaufvertrag-pdf.document.js';
import type { KaufvertragSnapshot } from './kaufvertrag-snapshot.js';

@Injectable()
export class KaufvertragPdfRenderer {
  constructor(private readonly renderer: TypstRenderer) {}

  async render(
    snapshot: KaufvertragSnapshot,
    assets: {
      tenantId: string;
      saleStatus: VehicleSaleStatus;
      logoPng?: Buffer;
    },
  ): Promise<Buffer> {
    this.assertFrozenLogo(snapshot, assets.logoPng);
    const document = buildKaufvertragDocument(
      assets.tenantId,
      snapshot,
      assets.logoPng,
      assets.saleStatus,
    );
    return Sentry.startSpan(
      { name: 'Render Kaufvertrag PDF', op: 'pdf.render' },
      () => this.renderer.render({ tenantId: assets.tenantId, ...document }),
    );
  }

  private assertFrozenLogo(
    snapshot: KaufvertragSnapshot,
    logoPng: Buffer | undefined,
  ): void {
    const logo = snapshot.branding.logo;
    if (!logo) return;
    if (
      !logoPng ||
      createHash('sha256').update(logoPng).digest('hex') !== logo.sha256
    ) {
      throw brandRenderInputUnavailable();
    }
  }
}
