import {
  isoDay,
  plainBranding,
  type TypstDocument,
} from '../../pdf-typst/typst-document.js';
import type { DisplayLanguage } from '../../common/i18n/display-language.js';

export interface CancellationMessageData {
  orderNumber: string;
  orderedOn: Date;
  supplierName: string;
  buyer: { name: string; email: string | null; phone: string | null };
  lines: { partNo: string; name: string; quantity: string; unit: string }[];
}

const TEXTS = {
  de: {
    title: 'Stornoanfrage',
    order: 'Bestellung',
    greeting: 'Guten Tag',
    ask: 'bitte stornieren Sie folgende Positionen der Bestellung',
    confirm: 'Bitte bestätigen Sie uns die Stornierung oder lehnen Sie sie ab.',
    closing: 'Freundliche Grüße',
    partNo: 'Artikel-Nr.',
    name: 'Bezeichnung',
    qty: 'Menge',
  },
  en: {
    title: 'Cancellation request',
    order: 'Purchase order',
    greeting: 'Dear',
    ask: 'please cancel the following lines of purchase order',
    confirm: 'Please confirm or decline the cancellation.',
    closing: 'Kind regards',
    partNo: 'Part no.',
    name: 'Description',
    qty: 'Quantity',
  },
} as const;

/** The e-mail, also the text to copy into a supplier portal. */
export function buildCancellationText(
  data: CancellationMessageData,
  language: DisplayLanguage,
): { subject: string; text: string } {
  const t = TEXTS[language];
  return {
    subject: `${t.title} ${data.orderNumber} – ${data.buyer.name}`,
    text: [
      `${t.greeting} ${data.supplierName},`,
      '',
      `${t.ask} ${data.orderNumber}:`,
      ...data.lines.map(
        (line) =>
          `- ${line.quantity} ${line.unit} × ${line.partNo} ${line.name}`,
      ),
      '',
      t.confirm,
      '',
      t.closing,
      data.buyer.name,
    ].join('\n'),
  };
}

export function buildCancellationDocument(
  tenantId: string,
  data: CancellationMessageData,
  language: DisplayLanguage,
): TypstDocument {
  const t = TEXTS[language];
  const title = `${t.title} ${data.orderNumber}`;
  return {
    snapshot: {
      schema_version: 2,
      tenant_id: tenantId,
      locale: language,
      title,
      issued_on: isoDay(data.orderedOn),
      footer: { label: title, page_numbers: true },
      watermark: null,
      branding: plainBranding(),
      blocks: [
        { type: 'title', text: title },
        {
          type: 'text',
          text: [data.buyer.name, data.buyer.email, data.buyer.phone]
            .filter(Boolean)
            .join('\n'),
        },
        { type: 'section', text: data.supplierName },
        { type: 'text', text: `${t.ask} ${data.orderNumber}:` },
        {
          type: 'table',
          columns: [
            { label: t.partNo, width_mm: 40, align: 'left' },
            { label: t.name, width_mm: null, align: 'left' },
            { label: t.qty, width_mm: 30, align: 'right' },
          ],
          rows: data.lines.map((line) => ({
            cells: [line.partNo, line.name, `${line.quantity} ${line.unit}`],
          })),
        },
        { type: 'text', text: t.confirm },
      ],
    },
  };
}
