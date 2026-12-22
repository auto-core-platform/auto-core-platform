import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { StockTransferStatus } from '@prisma/client';
import type { Page } from 'playwright';
import { loadTenantDefaultLocale } from '../common/i18n/customer-document-language.js';
import { createPdfTranslator } from '../common/i18n/pdf-i18n.js';
import { PlaywrightBrowserService } from '../common/index.js';
import {
  buildPdfFooterTemplate,
  escapeHtml,
} from '../common/pdf/pdf-layout.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { attachLineBins } from './stock-transfer-bins.js';
import {
  buildStockTransferDocumentHtml,
  stockTransferDocumentTitle,
  type StockTransferDocumentKind,
} from './stock-transfer-document.html.js';
import {
  buildDocumentLines,
  suggestPickSplits,
} from './stock-transfer-document-lines.js';
import { StockTransferAccessService } from './stock-transfer-access.service.js';
import type { StockTransferWithSitesAndLines } from './stock-transfer-serializer.js';
import { TRANSFER_INCLUDE } from './stock-transfer-include.js';
import { openGuardedPdfPage } from '../common/pdf/pdf-page-factory.js';

const ALLOWED_STATUSES: Record<
  StockTransferDocumentKind,
  StockTransferStatus[]
> = {
  'packing-slip': [StockTransferStatus.APPROVED, StockTransferStatus.SHIPPED],
  'delivery-note': [StockTransferStatus.SHIPPED, StockTransferStatus.COMPLETED],
};

const PDF_PAGE_OPTIONS = (footerTemplate: string) => ({
  format: 'A4' as const,
  margin: { top: '50px', right: '50px', bottom: '70px', left: '50px' },
  displayHeaderFooter: true,
  headerTemplate: '<div></div>',
  footerTemplate,
  printBackground: true,
});

async function loadPrintableHtml(page: Page, html: string): Promise<void> {
  await page.setContent(html, { timeout: 10_000 });
}

export type StockTransferPdf = { filename: string; pdf: Buffer };

@Injectable()
export class StockTransferDocumentService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    private readonly accessService: StockTransferAccessService,
    private readonly browserService: PlaywrightBrowserService,
  ) {}

  /**
   * Renders the packing slip (pick list) or delivery note on demand. Nothing is stored:
   * the content follows the transfer's current state. Tenant-scoped; 404 without membership
   * on either site, 403 for the pick list without membership on the source site.
   */
  async render(
    id: string,
    kind: StockTransferDocumentKind,
  ): Promise<StockTransferPdf> {
    const access = await this.accessService.loadCallerAccess();
    const siteIds = [...access.accessBySite.keys()];
    const found = await this.prisma.stockTransfer.findFirst({
      where: {
        id,
        tenant_id: access.tenantId,
        OR: [
          { from_site_id: { in: siteIds } },
          { to_site_id: { in: siteIds } },
        ],
      },
      include: TRANSFER_INCLUDE,
    });
    if (!found) {
      throw new NotFoundException('Stock transfer not found');
    }
    const transfer: StockTransferWithSitesAndLines = found;
    const fromAccess = access.accessBySite.has(transfer.from_site_id);
    if (kind === 'packing-slip' && !fromAccess) {
      throw new ForbiddenException(
        'The packing slip requires an active membership on the from-site.',
      );
    }
    if (!ALLOWED_STATUSES[kind].includes(transfer.status)) {
      throw new BadRequestException(
        `The ${kind} is not available for a transfer in status ${transfer.status}.`,
      );
    }
    await attachLineBins(this.prisma, access.tenantId, [transfer]);

    const locale = await loadTenantDefaultLocale(this.prisma, access.tenantId);
    const quantity = (line: (typeof transfer.lines)[number]) =>
      kind === 'packing-slip' &&
      transfer.status === StockTransferStatus.APPROVED
        ? line.approved_qty
        : line.shipped_qty;
    const pickSplits = await suggestPickSplits(
      this.prisma,
      access.tenantId,
      transfer,
      kind,
    );
    const html = buildStockTransferDocumentHtml(
      {
        kind,
        transferNumber: transfer.transfer_number,
        fromSiteName: transfer.from_site?.name ?? '',
        toSiteName: transfer.to_site?.name ?? '',
        requestedAt: transfer.createdAt,
        printedAt: new Date(),
        lines: buildDocumentLines(
          transfer.lines.filter((line) => quantity(line).gt(0)),
          quantity,
          { showBins: fromAccess, pickSplits },
        ),
      },
      locale,
      escapeHtml,
    );
    const title = stockTransferDocumentTitle(kind, locale);
    const pdf = await this.renderPdf(
      html,
      escapeHtml(
        createPdfTranslator(locale)('stockTransfer.footer', {
          title,
          number: transfer.transfer_number,
        }),
      ),
      locale,
    );
    return {
      filename: `${kind}-${transfer.transfer_number}.pdf`,
      pdf,
    };
  }

  private async renderPdf(
    html: string,
    footerTitleHtml: string,
    locale: Parameters<typeof buildPdfFooterTemplate>[1],
  ): Promise<Buffer> {
    const browser = await this.browserService.getBrowser();
    const page = await openGuardedPdfPage(browser);
    try {
      await loadPrintableHtml(page, html);
      const pdf = await this.browserService.withTimeout(
        page.pdf(
          PDF_PAGE_OPTIONS(buildPdfFooterTemplate(footerTitleHtml, locale)),
        ),
        15_000,
        'Stock transfer PDF render timed out after 15 seconds',
      );
      return Buffer.from(pdf);
    } finally {
      await page.close().catch(() => undefined);
    }
  }
}
