import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { createPdfTranslator } from '../common/i18n/pdf-i18n.js';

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
