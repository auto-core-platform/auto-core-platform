import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { createPdfTranslator } from '../common/i18n/pdf-i18n.js';
import { code128Svg } from '../common/pdf/code128.js';
import {
  buildBasePdfStyles,
  type EscapeHtml,
} from '../common/pdf/pdf-layout.js';

export const StockTransferDocumentKindEnum = {
  PackingSlip: 'packing-slip',
  DeliveryNote: 'delivery-note',
} as const;

export type StockTransferDocumentKind =
  (typeof StockTransferDocumentKindEnum)[keyof typeof StockTransferDocumentKindEnum];

export type StockTransferDocumentLine = {
  sku: string;
  name: string;
  qty: string;
  binCode: string | null;
};

export type StockTransferDocumentData = {
  kind: StockTransferDocumentKind;
  transferNumber: string;
  fromSiteName: string;
  toSiteName: string;
  requestedAt: Date;
  printedAt: Date;
  lines: StockTransferDocumentLine[];
};

const BINS_LAST = '￿';

/** Pick order: by bin code (no bin last), then part number. */
export function sortPickLines(
  lines: StockTransferDocumentLine[],
): StockTransferDocumentLine[] {
  return [...lines].sort(
    (a, b) =>
      (a.binCode ?? BINS_LAST).localeCompare(b.binCode ?? BINS_LAST, 'en') ||
      a.sku.localeCompare(b.sku, 'en'),
  );
}

function barcodeSvg(transferNumber: string): string {
  try {
    return code128Svg(transferNumber, { height: 48, moduleWidth: 1.6 });
  } catch {
    // Characters Code 128 B cannot hold: the printed number still identifies the transfer.
    return '';
  }
}

export const formatDateTime = (date: Date, locale: DisplayLanguage): string =>
  new Intl.DateTimeFormat(locale === 'de' ? 'de-AT' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Europe/Vienna',
  }).format(date);

export function stockTransferDocumentTitle(
  kind: StockTransferDocumentKind,
  locale: DisplayLanguage,
): string {
  const t = createPdfTranslator(locale);
  return t(
    kind === 'packing-slip'
      ? 'stockTransfer.packingSlipTitle'
      : 'stockTransfer.deliveryNoteTitle',
  );
}

export function buildStockTransferDocumentHtml(
  data: StockTransferDocumentData,
  locale: DisplayLanguage,
  e: EscapeHtml,
): string {
  const t = createPdfTranslator(locale);
  const title = stockTransferDocumentTitle(data.kind, locale);
  const lines =
    data.kind === 'packing-slip' ? sortPickLines(data.lines) : data.lines;
  const rows = lines
    .map(
      (line, index) =>
        `<tr><td>${index + 1}</td><td>${e(line.sku)}</td><td>${e(line.name)}</td>` +
        `<td class="num">${e(line.qty)}</td>` +
        `<td>${e(line.binCode ?? t('stockTransfer.noBin'))}</td>` +
        `<td class="check"><span class="box"></span></td></tr>`,
    )
    .join('');
  return `<!DOCTYPE html>
<html lang="${e(t('stockTransfer.htmlLang'))}">
<head>
<meta charset="utf-8">
<title>${e(title)}</title>
<style>
${buildBasePdfStyles()}
h1 { font-size: 20px; margin: 0 0 4px; }
.head { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 18px; }
.meta th { text-align: left; padding: 2px 12px 2px 0; color: #374151; font-weight: 600; border: 0; }
.meta td { border: 0; padding: 2px 0; }
.barcode { display: block; }
.num { text-align: right; }
.check { text-align: center; width: 60px; }
.box { display: inline-block; width: 14px; height: 14px; border: 1px solid #111827; }
th, td { padding: 6px 6px; }
</style>
</head>
<body>
<div class="head">
  <div>
    <h1>${e(title)}</h1>
    <table class="meta">
      <tr><th>${e(t('stockTransfer.number'))}</th><td>${e(data.transferNumber)}</td></tr>
      <tr><th>${e(t('stockTransfer.from'))}</th><td>${e(data.fromSiteName)}</td></tr>
      <tr><th>${e(t('stockTransfer.to'))}</th><td>${e(data.toSiteName)}</td></tr>
      <tr><th>${e(t('stockTransfer.requestedAt'))}</th><td>${e(formatDateTime(data.requestedAt, locale))}</td></tr>
      <tr><th>${e(t('stockTransfer.printedAt'))}</th><td>${e(formatDateTime(data.printedAt, locale))}</td></tr>
    </table>
  </div>
  <div>${barcodeSvg(data.transferNumber)}</div>
</div>
<table class="lines">
  <thead><tr>
    <th>${e(t('stockTransfer.pos'))}</th><th>${e(t('stockTransfer.sku'))}</th>
    <th>${e(t('stockTransfer.name'))}</th><th class="num">${e(t('stockTransfer.qty'))}</th>
    <th>${e(t('stockTransfer.bin'))}</th><th class="check">${e(t('stockTransfer.checked'))}</th>
  </tr></thead>
  <tbody>${rows}</tbody>
</table>
</body>
</html>`;
}
