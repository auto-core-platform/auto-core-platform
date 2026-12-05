import { Injectable } from '@nestjs/common';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Sentry from '@sentry/node';
import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import { PlaywrightBrowserService } from '../../common/index.js';
import { installPdfRendererRequestGuard } from '../../common/pdf/pdf-page-request-guard.js';
import {
  buildPdfFooterTemplate,
  escapeHtml,
} from '../../common/pdf/pdf-layout.js';
import { createPdfTranslator } from '../../common/i18n/pdf-i18n.js';
import { loadBundledBrandFontCss } from '../../document-branding/bundled-brand-font-css.js';
import { resolveBrandingLogoDataUrl } from '../../invoices/invoice-pdf-render-inputs.helpers.js';
import { buildBrandedLetterheadHeaderTemplate } from '../../invoices/invoice-pdf.layout.js';
import type { InvoiceSnapshot } from '../../invoices/invoice-snapshot.js';
import {
  buildTyreReceiptHtmlDocument,
  type TyreReceiptData,
} from './tyre-receipt.html.js';

@Injectable()
export class TyreReceiptRenderer {
  private readonly assetDirectory = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../document-branding/assets',
  );

  constructor(private readonly browserService: PlaywrightBrowserService) {}

  async render(
    data: TyreReceiptData,
    options: {
      documentLocale: DisplayLanguage;
      branding?: InvoiceSnapshot['branding'];
      logoPng?: Buffer;
    },
  ): Promise<Buffer> {
    const { branding } = options;
    const logoDataUrl = branding
      ? resolveBrandingLogoDataUrl(branding, options.logoPng)
      : null;
    const fontFaceCss = branding
      ? ((await loadBundledBrandFontCss(this.assetDirectory)) ?? '')
      : '';
    const headerTemplate = branding
      ? buildBrandedLetterheadHeaderTemplate(
          branding,
          logoDataUrl,
          escapeHtml,
          fontFaceCss,
        )
      : '<div></div>';
    const title = createPdfTranslator(options.documentLocale)(
      'tyreReceipt.title',
    );

    return Sentry.startSpan(
      { name: 'Render Tyre Receipt PDF', op: 'pdf.render' },
      async () => {
        const browser = await this.browserService.getBrowser();
        const page = await browser.newPage();
        try {
          await installPdfRendererRequestGuard(page);
          await page.setContent(
            buildTyreReceiptHtmlDocument(
              data,
              options.documentLocale,
              escapeHtml,
            ),
            { timeout: 10_000 },
          );
          const pdf = await this.browserService.withTimeout(
            page.pdf({
              format: 'A4',
              margin: branding
                ? { top: '32mm', right: '16mm', bottom: '70px', left: '16mm' }
                : { top: '50px', right: '50px', bottom: '70px', left: '50px' },
              displayHeaderFooter: true,
              headerTemplate,
              footerTemplate: buildPdfFooterTemplate(
                `${escapeHtml(title)} ${escapeHtml(data.receiptNo)}`,
                options.documentLocale,
              ),
              printBackground: true,
            }),
            15_000,
            'Tyre receipt PDF render timed out after 15 seconds',
          );
          return Buffer.from(pdf);
        } finally {
          await page.close().catch(() => undefined);
        }
      },
    );
  }
}
