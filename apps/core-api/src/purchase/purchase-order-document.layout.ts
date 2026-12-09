import type { DisplayLanguage } from '../common/i18n/display-language.js';

export interface PurchaseOrderDocumentData {
  orderNumber: string;
  createdAt: Date;
  buyer: {
    name: string;
    street: string | null;
    zipCity: string | null;
    email: string | null;
    phone: string | null;
  };
  vendor: { name: string; email: string; accountNumber: string };
  lines: {
    position: number;
    vendorArticleNo: string | null;
    sku: string;
    name: string;
    quantity: string;
    unit: string;
    unitCost: string;
    lineTotal: string;
  }[];
  total: string;
}

const LABELS = {
  de: {
    title: 'Bestellung',
    date: 'Datum',
    vendor: 'Lieferant',
    account: 'Kundennummer',
    pos: 'Pos.',
    article: 'Artikel-Nr. Lieferant',
    sku: 'Unsere Nr.',
    description: 'Bezeichnung',
    qty: 'Menge',
    unitPrice: 'EK-Preis',
    total: 'Summe',
    sum: 'Gesamtsumme netto',
    delivery: 'Liefertermin: nach Vereinbarung',
  },
  en: {
    title: 'Purchase order',
    date: 'Date',
    vendor: 'Vendor',
    account: 'Account no.',
    pos: 'No.',
    article: 'Vendor article no.',
    sku: 'Our no.',
    description: 'Description',
    qty: 'Qty',
    unitPrice: 'Unit cost',
    total: 'Total',
    sum: 'Total net',
    delivery: 'Delivery date: as agreed',
  },
} as const;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(date: Date, language: DisplayLanguage): string {
  return new Intl.DateTimeFormat(language === 'de' ? 'de-AT' : 'en-GB', {
    timeZone: 'Europe/Vienna',
  }).format(date);
}

export function buildPurchaseOrderHtml(
  data: PurchaseOrderDocumentData,
  language: DisplayLanguage,
): string {
  const t = LABELS[language];
  const e = escapeHtml;
  const buyerLines = [
    data.buyer.street,
    data.buyer.zipCity,
    data.buyer.email,
    data.buyer.phone,
  ]
    .filter((line): line is string => Boolean(line))
    .map((line) => `<div>${e(line)}</div>`)
    .join('');
  const rows = data.lines
    .map(
      (line) => `<tr>
        <td>${line.position}</td>
        <td>${e(line.vendorArticleNo ?? '–')}</td>
        <td>${e(line.sku)}</td>
        <td>${e(line.name)}</td>
        <td class="num">${e(line.quantity)} ${e(line.unit)}</td>
        <td class="num">${e(line.unitCost)}</td>
        <td class="num">${e(line.lineTotal)}</td>
      </tr>`,
    )
    .join('');
  return `<!doctype html>
<html lang="${language}"><head><meta charset="utf-8"><style>
  body { font-family: Helvetica, Arial, sans-serif; font-size: 10pt; color: #111; }
  header { display: flex; justify-content: space-between; margin-bottom: 24px; }
  h1 { font-size: 18pt; margin: 0 0 4px; }
  table { width: 100%; border-collapse: collapse; margin-top: 16px; }
  th, td { border-bottom: 1px solid #ccc; padding: 4px 6px; text-align: left; vertical-align: top; }
  .num { text-align: right; white-space: nowrap; }
  .sum { margin-top: 12px; text-align: right; font-weight: bold; }
  .meta { margin-top: 16px; }
</style></head><body>
  <header>
    <div><strong>${e(data.buyer.name)}</strong>${buyerLines}</div>
    <div><h1>${t.title} ${e(data.orderNumber)}</h1>
      <div>${t.date}: ${e(formatDate(data.createdAt, language))}</div></div>
  </header>
  <div><strong>${t.vendor}</strong><div>${e(data.vendor.name)}</div>
    <div>${e(data.vendor.email)}</div>
    <div>${t.account}: ${e(data.vendor.accountNumber)}</div></div>
  <table><thead><tr>
    <th>${t.pos}</th><th>${t.article}</th><th>${t.sku}</th><th>${t.description}</th>
    <th class="num">${t.qty}</th><th class="num">${t.unitPrice}</th><th class="num">${t.total}</th>
  </tr></thead><tbody>${rows}</tbody></table>
  <div class="sum">${t.sum}: ${e(data.total)}</div>
  <div class="meta">${t.delivery}</div>
</body></html>`;
}

export function buildPurchaseOrderEmail(
  data: PurchaseOrderDocumentData,
  language: DisplayLanguage,
): { subject: string; text: string } {
  if (language === 'en') {
    return {
      subject: `Purchase order ${data.orderNumber} from ${data.buyer.name}`,
      text: [
        `Dear ${data.vendor.name},`,
        '',
        `please find our purchase order ${data.orderNumber} attached as PDF.`,
        '',
        `Kind regards`,
        data.buyer.name,
      ].join('\n'),
    };
  }
  return {
    subject: `Bestellung ${data.orderNumber} von ${data.buyer.name}`,
    text: [
      `Guten Tag ${data.vendor.name},`,
      '',
      `anbei erhalten Sie unsere Bestellung ${data.orderNumber} als PDF.`,
      '',
      'Freundliche Grüße',
      data.buyer.name,
    ].join('\n'),
  };
}
