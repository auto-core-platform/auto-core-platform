import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { createPdfTranslator } from '../common/i18n/pdf-i18n.js';
import {
  barcodeBlocks,
  isoDay,
  plainBranding,
  type TypstDocument,
} from '../pdf-typst/typst-document.js';
import {
  formatDateTime,
  sortPickLines,
  stockTransferDocumentTitle,
  type StockTransferDocumentData,
} from './stock-transfer-document.content.js';

export function buildStockTransferDocument(
  tenantId: string,
  data: StockTransferDocumentData,
  locale: DisplayLanguage,
): TypstDocument {
  const t = createPdfTranslator(locale);
  const title = stockTransferDocumentTitle(data.kind, locale);
  const lines =
    data.kind === 'packing-slip' ? sortPickLines(data.lines) : data.lines;
  return {
    snapshot: {
      schema_version: 2,
      tenant_id: tenantId,
      locale,
      title: `${title} ${data.transferNumber}`,
      issued_on: isoDay(data.printedAt),
      footer: {
        label: t('stockTransfer.footer', {
          title,
          number: data.transferNumber,
        }),
        page_numbers: true,
      },
      watermark: null,
      branding: plainBranding(),
      blocks: [
        {
          type: 'columns',
          widths: [3, 2],
          columns: [
            [
              { type: 'title', text: title },
              {
                type: 'fields',
                rows: [
                  {
                    label: t('stockTransfer.number'),
                    value: data.transferNumber,
                  },
                  { label: t('stockTransfer.from'), value: data.fromSiteName },
                  { label: t('stockTransfer.to'), value: data.toSiteName },
                  {
                    label: t('stockTransfer.requestedAt'),
                    value: formatDateTime(data.requestedAt, locale),
                  },
                  {
                    label: t('stockTransfer.printedAt'),
                    value: formatDateTime(data.printedAt, locale),
                  },
                ],
              },
            ],
            barcodeBlocks(data.transferNumber),
          ],
        },
        { type: 'gap', mm: 4 },
        {
          type: 'table',
          columns: [
            { label: t('stockTransfer.pos'), width_mm: 12, align: 'left' },
            { label: t('stockTransfer.sku'), width_mm: 34, align: 'left' },
            { label: t('stockTransfer.name'), width_mm: null, align: 'left' },
            { label: t('stockTransfer.qty'), width_mm: 18, align: 'right' },
            { label: t('stockTransfer.bin'), width_mm: 26, align: 'left' },
            {
              label: t('stockTransfer.checked'),
              width_mm: 20,
              align: 'center',
              kind: 'checkbox',
            },
          ],
          rows: lines.map((line, index) => ({
            cells: [
              String(index + 1),
              line.sku,
              line.name,
              line.qty,
              line.binCode ?? t('stockTransfer.noBin'),
              '',
            ],
          })),
        },
      ],
    },
  };
}
